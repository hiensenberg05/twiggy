import asyncio
from contextlib import asynccontextmanager, suppress
import os
from pathlib import Path
import uuid
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import router as api_router
from app.api.voice_ws import ws_router
from app.auth.security import resolve_user_from_token
from app.database.session import Base, SessionLocal, engine
from app.mcp.server import current_user_id_var, mcp
from app.models import entities as _entities  # noqa: F401
from app.models.entities import Order, OrderEvent
from app.observability import log_event, structured_logging_middleware
from app.services.commerce import ORDER_LIFECYCLE

mcp_app = mcp.http_app(path="/", transport="streamable-http", stateless_http=True)

SIMULATOR_ENABLED = os.getenv("ORDER_SIMULATOR_ENABLED", "true").lower() == "true"
SIMULATOR_INTERVAL_SECONDS = int(os.getenv("ORDER_SIMULATOR_INTERVAL_SECONDS", "30"))


async def _order_status_simulator_worker() -> None:
    """Background asyncio worker advancing active orders through ORDER_LIFECYCLE."""
    while True:
        await asyncio.sleep(SIMULATOR_INTERVAL_SECONDS)
        db = SessionLocal()
        try:
            active_orders = (
                db.query(Order)
                .filter(Order.status.in_(ORDER_LIFECYCLE[:-1]))
                .limit(25)
                .all()
            )
            advanced = 0
            for order in active_orders:
                idx = ORDER_LIFECYCLE.index(order.status)
                next_status = ORDER_LIFECYCLE[idx + 1]
                order.status = next_status
                db.add(
                    OrderEvent(
                        id=f"ev_{uuid.uuid4().hex[:16]}",
                        order_id=order.id,
                        status=next_status,
                        payload={"source": "background_simulator"},
                    )
                )
                advanced += 1
            if advanced:
                db.commit()
                log_event("order_simulator_tick", advanced_count=advanced)
        except Exception as exc:
            db.rollback()
            log_event("order_simulator_error", error_type=type(exc).__name__)
        finally:
            db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    worker_task = (
        asyncio.create_task(_order_status_simulator_worker()) if SIMULATOR_ENABLED else None
    )
    try:
        async with mcp_app.lifespan(app):
            yield
    finally:
        if worker_task:
            worker_task.cancel()
            with suppress(asyncio.CancelledError):
                await worker_task


app = FastAPI(
    title="Twiggy Genie Commerce API & MCP Server",
    version="0.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def logging_and_mcp_auth_middleware(request: Request, call_next):
    if request.url.path.startswith("/mcp"):
        auth_header = request.headers.get("authorization", "")
        if not auth_header.lower().startswith("bearer "):
            log_event("mcp_auth_denied", path=request.url.path, reason="missing_bearer")
            return JSONResponse(
                status_code=401,
                content={"error": "UNAUTHORIZED", "detail": "Missing Bearer token for /mcp."},
            )
        raw_token = auth_header[7:].strip()
        db = SessionLocal()
        try:
            user = resolve_user_from_token(db, raw_token)
            token_ctx = current_user_id_var.set(user.id)
        except HTTPException as exc:
            log_event("mcp_auth_denied", path=request.url.path, reason="invalid_token")
            return JSONResponse(
                status_code=exc.status_code,
                content={"error": "UNAUTHORIZED", "detail": str(exc.detail)},
            )
        finally:
            db.close()

        try:
            return await structured_logging_middleware(request, call_next)
        finally:
            current_user_id_var.reset(token_ctx)

    return await structured_logging_middleware(request, call_next)


app.include_router(api_router)
app.include_router(ws_router)
app.mount("/mcp", mcp_app)

FRONTEND_DIST_DIR = Path(
    os.getenv("FRONTEND_DIST_DIR", str(Path(__file__).resolve().parents[3] / "frontend" / "dist"))
)
_INDEX_HTML = FRONTEND_DIST_DIR / "index.html"

if _INDEX_HTML.is_file():
    for _sub in ("assets", "images", "data"):
        _subdir = FRONTEND_DIST_DIR / _sub
        if _subdir.is_dir():
            app.mount(f"/{_sub}", StaticFiles(directory=str(_subdir)), name=f"frontend_{_sub}")


@app.get("/")
def root():
    if _INDEX_HTML.is_file():
        return FileResponse(str(_INDEX_HTML))
    return {
        "service": "Twiggy Genie API & MCP Server",
        "version": "0.3.0",
        "docs": "/docs",
        "health": "/api/health",
        "mcp_endpoint": "/mcp",
        "agent_chat": "/api/agent/chat",
        "agent_chat_stream": "/api/agent/chat/stream",
    }


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if not _INDEX_HTML.is_file() or full_path.startswith(
        ("api/", "mcp", "docs", "redoc", "openapi.json")
    ):
        raise HTTPException(status_code=404, detail="Not found")
    candidate = (FRONTEND_DIST_DIR / full_path).resolve()
    if candidate.is_file() and FRONTEND_DIST_DIR.resolve() in candidate.parents:
        return FileResponse(str(candidate))
    return FileResponse(str(_INDEX_HTML))
