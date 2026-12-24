"""Sarvam AI Voice Layer (STT + TTS) sitting purely on top of the Genie Agent.

Zero duplicated business logic — voice simply transcribes user audio to text
(Saarika STT), runs the exact same guarded Genie Agent, and speaks the reply
back (Bulbul v3 TTS) while measuring stt_latency_ms / tts_latency_ms and
logging spans to Langfuse.
"""

import re
import time
from typing import Any
import httpx
from fastapi import HTTPException

from app.config import settings
from app.tracing import flush_traces, start_observation

SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"
SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech"


def clean_text_for_speech(text: str, max_chars: int = 450) -> str:
    """Strip markdown tables/formatting so TTS sounds natural and stays fast."""
    cleaned = text or ""
    # Drop markdown table lines
    lines = []
    for line in cleaned.splitlines():
        s = line.strip()
        if s.startswith("|") and s.endswith("|"):
            continue
        lines.append(s)
    cleaned = " ".join(lines)
    cleaned = re.sub(r"[*_`#>]+", "", cleaned)
    cleaned = re.sub(r"₹\s*(\d+)", r"\1 rupees", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_chars:
        cleaned = cleaned[:max_chars].rsplit(" ", 1)[0] + "."
    return cleaned or "Done."


def transcribe_audio(
    audio_bytes: bytes,
    filename: str = "recording.webm",
    content_type: str = "audio/webm",
    language_code: str = "unknown",
) -> dict[str, Any]:
    if not settings.SARVAM_API_KEY:
        raise HTTPException(status_code=503, detail="SARVAM_API_KEY is not configured in .env")
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio upload.")

    # Strip codec suffix (e.g. 'audio/webm;codecs=opus' -> 'audio/webm') so Sarvam STT never rejects it
    clean_ctype = (content_type or "audio/webm").split(";")[0].strip().lower()
    ext = "webm"
    if "wav" in clean_ctype:
        ext = "wav"
    elif "mp4" in clean_ctype or "m4a" in clean_ctype:
        ext = "mp4"
    elif "ogg" in clean_ctype:
        ext = "ogg"
    elif "mpeg" in clean_ctype or "mp3" in clean_ctype:
        ext = "mp3"
    safe_filename = filename if filename and "." in filename else f"recording.{ext}"

    t0 = time.perf_counter()
    headers = {"api-subscription-key": settings.SARVAM_API_KEY}
    data = {
        "model": settings.SARVAM_STT_MODEL,
        "language_code": language_code,
    }
    files = {"file": (safe_filename, audio_bytes, clean_ctype)}

    with start_observation(
        name="sarvam_stt",
        as_type="span",
        input={"bytes": len(audio_bytes), "content_type": content_type, "model": settings.SARVAM_STT_MODEL},
    ) as span:
        try:
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(SARVAM_STT_URL, headers=headers, data=data, files=files)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"Sarvam STT request failed: {exc}") from exc

        latency_ms = round((time.perf_counter() - t0) * 1000)
        if resp.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"Sarvam STT error ({resp.status_code}): {resp.text[:240]}",
            )
        payload = resp.json()
        transcript = (payload.get("transcript") or "").strip()
        detected_lang = payload.get("language_code") or "en-IN"
        if span is not None:
            try:
                span.update(
                    output={"transcript": transcript, "language_code": detected_lang, "latency_ms": latency_ms}
                )
            except Exception:
                pass
    flush_traces()
    return {
        "transcript": transcript,
        "language_code": detected_lang,
        "stt_latency_ms": latency_ms,
    }


def synthesize_speech(
    text: str,
    target_language_code: str = "hi-IN",
    speaker: str | None = None,
) -> dict[str, Any]:
    if not settings.SARVAM_API_KEY:
        raise HTTPException(status_code=503, detail="SARVAM_API_KEY is not configured in .env")

    spoken_text = clean_text_for_speech(text)
    use_speaker = speaker or settings.SARVAM_TTS_SPEAKER
    # Sarvam accepts en-IN, hi-IN, etc. Default hi-IN handles Hinglish naturally.
    lang = target_language_code if target_language_code in ("hi-IN", "en-IN") else "hi-IN"

    t0 = time.perf_counter()
    headers = {
        "api-subscription-key": settings.SARVAM_API_KEY,
        "Content-Type": "application/json",
    }
    body = {
        "text": spoken_text,
        "target_language_code": lang,
        "speaker": use_speaker,
        "model": settings.SARVAM_TTS_MODEL,
    }

    with start_observation(
        name="sarvam_tts",
        as_type="span",
        input={"chars": len(spoken_text), "language_code": lang, "model": settings.SARVAM_TTS_MODEL, "speaker": use_speaker},
    ) as span:
        try:
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(SARVAM_TTS_URL, headers=headers, json=body)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"Sarvam TTS request failed: {exc}") from exc

        latency_ms = round((time.perf_counter() - t0) * 1000)
        if resp.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"Sarvam TTS error ({resp.status_code}): {resp.text[:240]}",
            )
        payload = resp.json()
        audios = payload.get("audios") or []
        if not audios:
            raise HTTPException(status_code=502, detail="Sarvam TTS returned no audio.")
        if span is not None:
            try:
                span.update(output={"audio_chars": len(audios[0]), "latency_ms": latency_ms})
            except Exception:
                pass
    flush_traces()
    return {
        "audio_base64": audios[0],
        "content_type": "audio/wav",
        "spoken_text": spoken_text,
        "tts_latency_ms": latency_ms,
    }
