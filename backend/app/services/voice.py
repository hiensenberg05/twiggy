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
from app.tracing import start_observation

SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"
SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech"

# Persistent HTTP/1.1 keep-alive connection pool saves ~150-300ms TLS handshake per voice turn
_sarvam_client = httpx.Client(
    timeout=30.0,
    limits=httpx.Limits(max_keepalive_connections=10, max_connections=20),
)


_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_HINGLISH_MARKERS = re.compile(
    r"\b(hai|hain|nahi|nhi|kya|bhai|yaar|chahiye|chaiye|chaye|pasand|teekha|theekha|tikha|meetha|halka|"
    r"bina|mangwa|mangwao|bhejo|karo|kro|kardo|karna|karein|karen|aaj|abhi|yeh|ye|woh|wo|mera|meri|aap|aapka|aapke|"
    r"mein|tak|se\s+kam|ke\s+andar|ke\s+liye|accha|achha|badhiya|bahut|thoda|zyada|kam|bilkul|zaroor|"
    r"wala|rahe|raha|liye|khana|milega|batao|btao|bataye|theek|thik|sahi|ji|haan|han|kuch|kuchh|"
    r"dikhao|dikhado|dedo|sasta|jaldi|mat|kaise|kitna|kitne)\b",
    re.IGNORECASE,
)


def is_hinglish_or_hindi(text: str) -> bool:
    """Return True if the user text contains Devanagari or Hinglish/Hindi markers."""
    t = text or ""
    return bool(_DEVANAGARI_RE.search(t) or _HINGLISH_MARKERS.search(t))


def detect_speech_language(text: str) -> str:
    """Choose Sarvam TTS language strictly from the actual reply text.

    - English replies -> 'en-IN' (crisp Indian English pronunciation, never Hindi accent)
    - Devanagari or Hinglish replies -> 'hi-IN'
    """
    t = text or ""
    if _DEVANAGARI_RE.search(t):
        return "hi-IN"
    hits = len(_HINGLISH_MARKERS.findall(t))
    return "hi-IN" if hits >= 2 else "en-IN"


def clean_text_for_speech(text: str, max_chars: int = 240) -> str:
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

    # Use Sarvam saaras:v4 with mode="translit" so Hindi/Hinglish speech stays in natural Hinglish
    # (Roman script, preserving the user's chosen language) instead of translating to English.
    # Gracefully falls back to configured STT model if unavailable.
    t0 = time.perf_counter()
    headers = {"api-subscription-key": settings.SARVAM_API_KEY}

    with start_observation(
        name="sarvam_stt",
        as_type="span",
        input={"bytes": len(audio_bytes), "content_type": content_type, "model": "saaras:v4"},
    ) as span:
        try:
            resp = _sarvam_client.post(
                SARVAM_STT_URL,
                headers=headers,
                data={"model": "saaras:v4", "mode": "translit"},
                files={"file": (safe_filename, audio_bytes, clean_ctype)},
            )
            if resp.status_code != 200:
                resp = _sarvam_client.post(
                    SARVAM_STT_URL,
                    headers=headers,
                    data={"model": settings.SARVAM_STT_MODEL, "language_code": language_code},
                    files={"file": (safe_filename, audio_bytes, clean_ctype)},
                )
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
        raw_lang = payload.get("language_code") or ""
        if raw_lang.startswith("hi") or _DEVANAGARI_RE.search(transcript) or _HINGLISH_MARKERS.search(transcript):
            detected_lang = "hi-IN"
        else:
            detected_lang = "en-IN"
        if span is not None:
            try:
                span.update(
                    output={"transcript": transcript, "language_code": detected_lang, "latency_ms": latency_ms}
                )
            except Exception:
                pass
    return {
        "transcript": transcript,
        "language_code": detected_lang,
        "stt_latency_ms": latency_ms,
    }


def synthesize_speech(
    text: str,
    target_language_code: str = "auto",
    speaker: str | None = None,
    max_chars: int = 240,
) -> dict[str, Any]:
    if not settings.SARVAM_API_KEY:
        raise HTTPException(status_code=503, detail="SARVAM_API_KEY is not configured in .env")

    spoken_text = clean_text_for_speech(text, max_chars=max_chars)
    use_speaker = speaker or settings.SARVAM_TTS_SPEAKER
    # Always match TTS voice strictly to the actual reply language (never force hi-IN on English text)
    if target_language_code in ("hi-IN", "en-IN") and target_language_code == detect_speech_language(spoken_text):
        lang = target_language_code
    else:
        lang = detect_speech_language(spoken_text)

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
            resp = _sarvam_client.post(SARVAM_TTS_URL, headers=headers, json=body)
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
    return {
        "audio_base64": audios[0],
        "content_type": "audio/wav",
        "spoken_text": spoken_text,
        "tts_latency_ms": latency_ms,
    }
