"""Structured JSON request/trace logging middleware (never logs secrets or JWTs)."""

import json
import logging
import time
import uuid
from fastapi import Request

logger = logging.getLogger("twiggy")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)
logger.setLevel(logging.INFO)


def log_event(event: str, **fields) -> None:
    # Defense-in-depth: strip any accidentally passed sensitive keys
    redacted_keys = {"password", "authorization", "token", "api_key", "jwt", "secret"}
    safe_fields = {
        k: ("[REDACTED]" if any(s in k.lower() for s in redacted_keys) else v)
        for k, v in fields.items()
    }
    record = {"event": event, "ts": round(time.time(), 3), **safe_fields}
    logger.info(json.dumps(record, ensure_ascii=False))


async def structured_logging_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or f"req_{uuid.uuid4().hex[:12]}"
    request.state.request_id = request_id
    t0 = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        response.headers["X-Request-ID"] = request_id
        log_event(
            "http_request",
            request_id=request_id,
            method=request.method,
            path=request.url.path,
            status_code=response.status_code,
            duration_ms=duration_ms,
        )
        return response
    except Exception as exc:
        duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        log_event(
            "http_error",
            request_id=request_id,
            method=request.method,
            path=request.url.path,
            error_type=type(exc).__name__,
            duration_ms=duration_ms,
        )
        raise
