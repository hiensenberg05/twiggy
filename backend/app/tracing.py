"""Safe Langfuse v5 tracing helper (graceful no-op if keys are unset or unavailable)."""

from contextlib import nullcontext
from typing import Any
from app.config import settings

_client: Any = None
_initialized = False


def get_langfuse():
    global _client, _initialized
    if _initialized:
        return _client
    _initialized = True
    if not settings.LANGFUSE_PUBLIC_KEY or not settings.LANGFUSE_SECRET_KEY:
        return None
    try:
        from langfuse import Langfuse

        _client = Langfuse(
            public_key=settings.LANGFUSE_PUBLIC_KEY,
            secret_key=settings.LANGFUSE_SECRET_KEY,
            base_url=settings.LANGFUSE_BASE_URL or settings.LANGFUSE_HOST,
        )
    except Exception:
        _client = None
    return _client


def start_observation(name: str, as_type: str = "span", **kwargs):
    lf = get_langfuse()
    if lf is None:
        return nullcontext(None)
    try:
        return lf.start_as_current_observation(name=name, as_type=as_type, **kwargs)
    except Exception:
        return nullcontext(None)


def record_score(
    trace_id: str | None,
    name: str,
    value: float | int,
    data_type: str = "NUMERIC",
    comment: str | None = None,
) -> bool:
    """Safely attach a numeric/boolean/categorical score to a Langfuse trace."""
    lf = get_langfuse()
    if lf is None or not trace_id:
        return False
    try:
        lf.create_score(
            trace_id=trace_id,
            name=name,
            value=value,
            data_type=data_type,
            comment=comment,
        )
        return True
    except Exception:
        return False


def flush_traces() -> None:
    lf = get_langfuse()
    if lf is None:
        return
    try:
        lf.flush()
    except Exception:
        pass
