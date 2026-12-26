"""Live WebSocket endpoint for real-time Voice <-> Genie Agent <-> TTS with barge-in interruption."""

import asyncio
from contextlib import suppress
import base64
import json
import threading
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.agent.genie import run_genie_agent
from app.auth.security import resolve_user_from_token
from app.database.session import SessionLocal
from app.services.chat_history import (
    append_message,
    get_or_create_conversation,
    get_session_state_for_agent,
)
from app.services.voice import synthesize_speech, transcribe_audio

ws_router = APIRouter()


@ws_router.websocket("/api/voice/ws")
async def voice_websocket(websocket: WebSocket):
    token = websocket.query_params.get("token", "").strip()
    if not token:
        auth_hdr = websocket.headers.get("authorization", "")
        if auth_hdr.lower().startswith("bearer "):
            token = auth_hdr[7:].strip()

    if not token:
        await websocket.close(code=4401, reason="Missing authentication token")
        return

    db = SessionLocal()
    try:
        user = resolve_user_from_token(db, token)
        user_id = user.id
    except Exception:
        db.close()
        await websocket.close(code=4401, reason="Invalid or expired token")
        return
    finally:
        db.close()

    await websocket.accept()
    await websocket.send_json({"type": "ready", "user_id": user_id})

    active_task: asyncio.Task | None = None
    active_cancel: threading.Event | None = None

    async def cancel_active():
        nonlocal active_task, active_cancel
        if active_cancel is not None:
            active_cancel.set()
        if active_task and not active_task.done():
            active_task.cancel()
            with suppress(asyncio.CancelledError):
                await active_task
        active_task = None
        active_cancel = None

    async def handle_turn(payload: dict, cancel_event: threading.Event):
        turn_db = SessionLocal()
        try:
            turn_user = resolve_user_from_token(turn_db, token)
            kind = payload.get("type")

            if cancel_event.is_set():
                return

            if kind == "tts":
                text = payload.get("text", "")
                lang = payload.get("language_code", "auto")
                tts_res = await asyncio.to_thread(synthesize_speech, text, lang)
                if cancel_event.is_set():
                    return
                await websocket.send_json(
                    {
                        "type": "tts",
                        "message_id": payload.get("message_id"),
                        **tts_res,
                    }
                )
                return

            user_message = payload.get("message", "")
            stt_ms = None
            lang_code = payload.get("language_code", "auto")

            if kind == "audio":
                b64 = payload.get("audio_base64", "")
                audio_bytes = base64.b64decode(b64) if b64 else b""
                stt_res = await asyncio.to_thread(
                    transcribe_audio,
                    audio_bytes,
                    "recording.webm",
                    payload.get("mime_type", "audio/webm"),
                    "unknown",
                )
                if cancel_event.is_set():
                    return
                user_message = stt_res["transcript"]
                stt_ms = stt_res["stt_latency_ms"]
                lang_code = stt_res["language_code"]
                await websocket.send_json({"type": "stt", **stt_res})
                if not user_message:
                    return

            history = payload.get("history") or []
            session_context = ""
            pending_action = None
            conv_id = payload.get("conversation_id")
            conv = None
            if conv_id or kind in ("audio", "text"):
                try:
                    conv = get_or_create_conversation(
                        turn_db, turn_user, conversation_id=conv_id, seed_title=user_message
                    )
                    if conv_id:
                        state = get_session_state_for_agent(turn_db, turn_user, conv.id, limit=12)
                        if state["history"]:
                            history = state["history"]
                        session_context = state["session_context"]
                        pending_action = state["pending_action"]
                    append_message(turn_db, turn_user, conv, role="user", content=user_message)
                except Exception:
                    conv = None

            agent_res = await asyncio.to_thread(
                run_genie_agent,
                turn_db,
                turn_user,
                user_message,
                history,
                6,
                cancel_event,
                session_context,
                pending_action,
            )
            if cancel_event.is_set() or agent_res.get("interrupted"):
                with suppress(Exception):
                    await websocket.send_json({"type": "interrupted"})
                return
            if conv is not None:
                try:
                    append_message(
                        turn_db,
                        turn_user,
                        conv,
                        role="assistant",
                        content=agent_res.get("reply", ""),
                        trace_id=agent_res.get("trace_id"),
                        metadata={
                            "steps": agent_res.get("steps") or [],
                            "dishes": agent_res.get("dishes") or [],
                            "pending_action": agent_res.get("pending_action"),
                            "warning": agent_res.get("warning"),
                            "latency_ms": agent_res.get("latency_ms"),
                            "memory": agent_res.get("memory"),
                        },
                    )
                    agent_res["conversation_id"] = conv.id
                    agent_res["conversation_title"] = conv.title
                except Exception:
                    pass
            # Stream textual reply immediately in fast progressive chunks so user sees words right away
            full_text = agent_res.get("reply") or ""
            await websocket.send_json(
                {
                    "type": "agent",
                    "user_message": user_message,
                    "stt_latency_ms": stt_ms,
                    "language_code": lang_code,
                    **agent_res,
                    "reply": "",
                }
            )
            # Launch TTS concurrently while text streams progressively to the UI!
            tts_task: asyncio.Task | None = None
            if payload.get("voice_reply") and not cancel_event.is_set():
                tts_task = asyncio.create_task(
                    asyncio.to_thread(synthesize_speech, full_text, "auto", None, 200)
                )

            words = full_text.split(" ")
            acc = ""
            chunk_size = max(1, len(words) // 8) if len(words) > 16 else 3
            for i in range(0, len(words), chunk_size):
                if cancel_event.is_set():
                    if tts_task:
                        tts_task.cancel()
                    with suppress(Exception):
                        await websocket.send_json({"type": "interrupted"})
                    return
                piece = " ".join(words[i : i + chunk_size])
                acc = f"{acc} {piece}".strip() if acc else piece
                await websocket.send_json(
                    {
                        "type": "agent_chunk",
                        "conversation_id": agent_res.get("conversation_id"),
                        "text": acc,
                        "done": i + chunk_size >= len(words),
                    }
                )
                await asyncio.sleep(0.018)

            if tts_task is not None:
                if cancel_event.is_set():
                    tts_task.cancel()
                    return
                tts_res = await tts_task
                if cancel_event.is_set():
                    return
                await websocket.send_json({"type": "tts", **tts_res})

        except asyncio.CancelledError:
            with suppress(Exception):
                await websocket.send_json({"type": "interrupted"})
            raise
        except Exception as exc:
            with suppress(Exception):
                await websocket.send_json({"type": "error", "detail": str(exc)})
        finally:
            turn_db.close()

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            msg_type = msg.get("type")
            if msg_type == "interrupt":
                await cancel_active()
                await websocket.send_json({"type": "interrupted"})
                continue

            if msg_type in ("audio", "text", "tts"):
                # Barge-in: immediately set cancel_event on the running worker thread + cancel task
                await cancel_active()
                active_cancel = threading.Event()
                active_task = asyncio.create_task(handle_turn(msg, active_cancel))

    except WebSocketDisconnect:
        await cancel_active()
