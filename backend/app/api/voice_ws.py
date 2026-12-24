"""Live WebSocket endpoint for real-time Voice <-> Genie Agent <-> TTS with barge-in interruption."""

import asyncio
from contextlib import suppress
import base64
import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.agent.genie import run_genie_agent
from app.auth.security import resolve_user_from_token
from app.database.session import SessionLocal
from app.services.chat_history import append_message, get_or_create_conversation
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

    async def cancel_active():
        nonlocal active_task
        if active_task and not active_task.done():
            active_task.cancel()
            with suppress(asyncio.CancelledError):
                await active_task
        active_task = None

    async def handle_turn(payload: dict):
        turn_db = SessionLocal()
        try:
            turn_user = resolve_user_from_token(turn_db, token)
            kind = payload.get("type")

            if kind == "tts":
                text = payload.get("text", "")
                lang = payload.get("language_code", "hi-IN")
                tts_res = await asyncio.to_thread(synthesize_speech, text, lang)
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
            lang_code = payload.get("language_code", "hi-IN")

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
                user_message = stt_res["transcript"]
                stt_ms = stt_res["stt_latency_ms"]
                lang_code = stt_res["language_code"]
                await websocket.send_json({"type": "stt", **stt_res})
                if not user_message:
                    return

            history = payload.get("history") or []
            conv_id = payload.get("conversation_id")
            conv = None
            if conv_id or kind in ("audio", "text"):
                try:
                    conv = get_or_create_conversation(
                        turn_db, turn_user, conversation_id=conv_id, seed_title=user_message
                    )
                    append_message(turn_db, turn_user, conv, role="user", content=user_message)
                except Exception:
                    conv = None

            agent_res = await asyncio.to_thread(
                run_genie_agent, turn_db, turn_user, user_message, history
            )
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
                            "warning": agent_res.get("warning"),
                            "latency_ms": agent_res.get("latency_ms"),
                            "memory": agent_res.get("memory"),
                        },
                    )
                    agent_res["conversation_id"] = conv.id
                    agent_res["conversation_title"] = conv.title
                except Exception:
                    pass
            await websocket.send_json(
                {
                    "type": "agent",
                    "user_message": user_message,
                    "stt_latency_ms": stt_ms,
                    "language_code": lang_code,
                    **agent_res,
                }
            )

            if payload.get("voice_reply"):
                tts_res = await asyncio.to_thread(
                    synthesize_speech, agent_res["reply"], lang_code or "hi-IN"
                )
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
                # Barge-in: any new turn cancels an in-flight turn immediately
                await cancel_active()
                active_task = asyncio.create_task(handle_turn(msg))

    except WebSocketDisconnect:
        await cancel_active()
