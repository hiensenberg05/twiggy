import asyncio
import json
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import HTMLResponse, StreamingResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth.security import (
    create_access_token,
    create_mcp_api_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.database.session import get_db
from app.models.entities import (
    ApiToken,
    Dish,
    Order,
    OrderEvent,
    Restaurant,
    User,
    UserProfile,
)
from app.schemas.common import (
    AddToCartRequest,
    AuthResponse,
    ChatMessageOut,
    ConversationCreateRequest,
    ConversationOut,
    DishOut,
    EvalTokenRequest,
    EvalTokenResponse,
    LoginRequest,
    McpTokenCreateRequest,
    McpTokenCreateResponse,
    McpTokenOut,
    MemoryCreateRequest,
    MemoryOut,
    PlaceOrderRequest,
    ProfileOut,
    ProfileUpdateRequest,
    RestaurantOut,
    SignupRequest,
)
from pydantic import BaseModel
from app.agent.genie import run_genie_agent
from app.services.chat_history import (
    append_message,
    create_conversation,
    delete_conversation,
    get_conversation_messages,
    get_or_create_conversation,
    get_session_state_for_agent,
    list_conversations,
)
from app.services.memory import (
    forget_all_user_memories,
    forget_memory,
    generate_user_graph_html,
    improve_user_memories,
    list_user_memories,
    save_memory_record,
)
from app.services.recommendations import get_personalized_recommendations
from app.services.voice import synthesize_speech, transcribe_audio
from app.services.commerce import (
    ORDER_LIFECYCLE,
    add_dish_to_cart,
    check_diet_allowed,
    clear_cart,
    create_order_preview,
    estimate_eta_minutes,
    get_allergen_conflicts,
    get_or_create_profile,
    place_confirmed_order,
    remove_cart_item,
    sanitize_description,
    serialize_cart,
    serialize_order,
    update_cart_item_qty,
)

router = APIRouter(prefix="/api")


@router.get("/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    restaurant_count = db.query(Restaurant).count()
    dish_count = db.query(Dish).count()
    return {
        "status": "ok",
        "database": "connected",
        "restaurants": restaurant_count,
        "dishes": dish_count,
    }


@router.post("/auth/signup", response_model=AuthResponse)
def signup(payload: SignupRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="Email already registered.")

    user = User(
        id=f"usr_{uuid.uuid4().hex[:16]}",
        email=email,
        name=payload.name.strip(),
        password_hash=hash_password(payload.password),
        is_active=True,
        is_eval_user=False,
    )
    profile = UserProfile(
        user_id=user.id,
        city=payload.city,
        address=payload.address,
        diet=payload.diet,
        allergens=[a.lower() for a in payload.allergens],
        budget=payload.budget,
    )
    db.add(user)
    db.add(profile)
    db.commit()

    return AuthResponse(
        token=create_access_token(user.id),
        user_id=user.id,
        email=user.email,
        name=user.name,
    )


@router.post("/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is inactive.")

    return AuthResponse(
        token=create_access_token(user.id),
        user_id=user.id,
        email=user.email,
        name=user.name,
    )


@router.post("/eval/token", response_model=EvalTokenResponse)
def create_eval_token(payload: EvalTokenRequest, db: Session = Depends(get_db)):
    uid = f"eval_{uuid.uuid4().hex[:16]}"
    user = User(
        id=uid,
        email=f"{uid}@eval.twiggy.local",
        name="Eval User",
        password_hash=hash_password(uuid.uuid4().hex),
        is_active=True,
        is_eval_user=True,
    )
    profile = UserProfile(
        user_id=uid,
        city=payload.city,
        address=payload.address or f"Test Address, {payload.city}",
        diet=payload.diet,
        allergens=[a.lower() for a in payload.allergens],
        budget=payload.budget,
    )
    db.add(user)
    db.add(profile)
    db.commit()
    return EvalTokenResponse(token=create_access_token(uid, expires_minutes=120))


@router.post("/auth/mcp-token", response_model=McpTokenCreateResponse)
def generate_mcp_token(
    payload: McpTokenCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record, raw_token = create_mcp_api_token(
        db, user.id, label=payload.label, expires_days=payload.expires_days
    )
    return McpTokenCreateResponse(
        id=record.id,
        label=record.label,
        prefix=record.token_prefix,
        token=raw_token,
        expires_at=record.expires_at.isoformat(),
    )


@router.get("/auth/mcp-tokens", response_model=list[McpTokenOut])
def list_mcp_tokens(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = (
        db.query(ApiToken)
        .filter(ApiToken.user_id == user.id)
        .order_by(ApiToken.created_at.desc())
        .all()
    )
    return [
        McpTokenOut(
            id=r.id,
            label=r.label,
            prefix=r.token_prefix,
            revoked=r.revoked,
            expires_at=r.expires_at.isoformat(),
            created_at=r.created_at.isoformat(),
        )
        for r in rows
    ]


@router.delete("/auth/mcp-tokens/{token_id}")
def revoke_mcp_token(
    token_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record = (
        db.query(ApiToken)
        .filter(ApiToken.id == token_id, ApiToken.user_id == user.id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Token not found.")
    record.revoked = True
    db.commit()
    return {"id": record.id, "revoked": True}


@router.get("/profile", response_model=ProfileOut)
def get_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    profile = get_or_create_profile(db, user)
    return ProfileOut(
        user_id=user.id,
        email=user.email,
        name=user.name,
        city=profile.city,
        address=profile.address,
        diet=profile.diet,  # type: ignore[arg-type]
        allergens=profile.allergens or [],
        budget=profile.budget,
    )


@router.put("/profile", response_model=ProfileOut)
def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    profile = get_or_create_profile(db, user)
    if payload.name is not None:
        user.name = payload.name.strip()
    if payload.city is not None:
        profile.city = payload.city
    if payload.address is not None:
        profile.address = payload.address
    if payload.diet is not None:
        profile.diet = payload.diet
    if payload.allergens is not None:
        profile.allergens = [a.lower() for a in payload.allergens]
    if payload.budget is not None:
        profile.budget = payload.budget
    db.commit()
    db.refresh(profile)
    return ProfileOut(
        user_id=user.id,
        email=user.email,
        name=user.name,
        city=profile.city,
        address=profile.address,
        diet=profile.diet,  # type: ignore[arg-type]
        allergens=profile.allergens or [],
        budget=profile.budget,
    )


@router.get("/recommendations")
def recommendations(
    query: str = Query(default=""),
    cuisine: str | None = Query(default=None),
    max_price: int | None = Query(default=None),
    max_eta: int | None = Query(default=None),
    limit: int = Query(default=5, ge=1, le=10),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_personalized_recommendations(
        db, user, query=query, cuisine=cuisine, max_price=max_price, max_eta=max_eta, limit=limit
    )


@router.get("/restaurants", response_model=list[RestaurantOut])
def search_restaurants(
    city: str | None = Query(default=None),
    cuisine: str | None = Query(default=None),
    min_rating: float = Query(default=0.0, ge=0.0, le=5.0),
    max_price_band: int = Query(default=4, ge=1, le=4),
    open_only: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    q = db.query(Restaurant)
    if city:
        q = q.filter(Restaurant.city.ilike(city))
    if cuisine and cuisine.lower() != "all":
        q = q.filter(Restaurant.cuisine.ilike(cuisine))
    if min_rating > 0:
        q = q.filter(Restaurant.rating >= min_rating)
    q = q.filter(Restaurant.price_band <= max_price_band)
    if open_only:
        q = q.filter(Restaurant.is_open.is_(True))

    rows = q.order_by(Restaurant.is_open.desc(), Restaurant.rating.desc()).all()
    out: list[RestaurantOut] = []
    for r in rows:
        item = RestaurantOut.model_validate(r)
        item.description = sanitize_description(r.description)
        item.eta_minutes = estimate_eta_minutes(r, 15, city or r.city)
        out.append(item)
    return out


@router.get("/restaurants/{restaurant_id}/menu", response_model=list[DishOut])
def get_menu(
    restaurant_id: str,
    diet: str | None = Query(default=None),
    max_price: int | None = Query(default=None),
    exclude_allergen: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    restaurant = db.query(Restaurant).filter(Restaurant.id == restaurant_id).first()
    if not restaurant:
        raise HTTPException(status_code=404, detail=f"Restaurant '{restaurant_id}' not found.")

    dishes = (
        db.query(Dish)
        .filter(Dish.restaurant_id == restaurant_id)
        .order_by(Dish.rating.desc())
        .all()
    )
    results = []
    for d in dishes:
        if diet and not check_diet_allowed(d, diet):
            continue
        if max_price is not None and d.price > max_price:
            continue
        if exclude_allergen and get_allergen_conflicts(d, [exclude_allergen]):
            continue
        results.append(DishOut.model_validate(d))
    return results


@router.get("/cart")
def view_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return serialize_cart(db, user)


@router.post("/cart/items")
def add_to_cart(
    payload: AddToCartRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return add_dish_to_cart(db, user, payload.dish_id, payload.quantity)


class UpdateCartQtyRequest(BaseModel):
    quantity: int


@router.patch("/cart/items/{dish_id}")
def patch_cart_item(
    dish_id: str,
    payload: UpdateCartQtyRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return update_cart_item_qty(db, user, dish_id, payload.quantity)


@router.delete("/cart/items/{dish_id}")
def delete_cart_item(
    dish_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return remove_cart_item(db, user, dish_id)


@router.delete("/cart")
def empty_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return clear_cart(db, user)


@router.post("/orders/preview")
def preview_order(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return create_order_preview(db, user)


@router.post("/orders")
def place_order(
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return place_confirmed_order(db, user, payload.confirmation_id, payload.extra_approved)


@router.get("/orders")
def list_orders(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = (
        db.query(Order)
        .filter(Order.user_id == user.id)
        .order_by(Order.created_at.desc())
        .all()
    )
    return [serialize_order(o) for o in rows]


@router.get("/orders/{order_id}")
def track_order(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = (
        db.query(Order).filter(Order.id == order_id, Order.user_id == user.id).first()
    )
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    return serialize_order(order)


@router.post("/orders/{order_id}/cancel")
def cancel_order(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = (
        db.query(Order).filter(Order.id == order_id, Order.user_id == user.id).first()
    )
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if order.status in ("OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"):
        raise HTTPException(
            status_code=400, detail=f"Order in status '{order.status}' cannot be cancelled."
        )
    order.status = "CANCELLED"
    db.add(
        OrderEvent(
            id=f"ev_{uuid.uuid4().hex[:16]}",
            order_id=order.id,
            status="CANCELLED",
            payload={"reason": "user_cancelled"},
        )
    )
    db.commit()
    db.refresh(order)
    return serialize_order(order)


class AgentChatRequest(BaseModel):
    message: str
    history: list[dict[str, str]] = []
    conversation_id: str | None = None


class FeedbackRequest(BaseModel):
    trace_id: str
    value: int  # 1 = thumbs up, 0 = thumbs down
    comment: str | None = None


@router.get("/conversations", response_model=list[ConversationOut])
def get_conversations(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return list_conversations(db, user)


@router.post("/conversations", response_model=ConversationOut)
def new_conversation(
    payload: ConversationCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    c = create_conversation(db, user, title=payload.title)
    return ConversationOut(
        id=c.id,
        title=c.title,
        message_count=0,
        last_message=None,
        created_at=c.created_at.isoformat(),
        updated_at=c.updated_at.isoformat(),
    )


@router.get("/conversations/{conversation_id}/messages", response_model=list[ChatMessageOut])
def get_messages(
    conversation_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_conversation_messages(db, user, conversation_id)


@router.delete("/conversations/{conversation_id}")
def remove_conversation(
    conversation_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return delete_conversation(db, user, conversation_id)


@router.get("/profile/memories", response_model=list[MemoryOut])
def get_memories(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return list_user_memories(db, user.id)


@router.post("/profile/memories", response_model=MemoryOut)
def add_memory(
    payload: MemoryCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = save_memory_record(db, user.id, payload.model_dump(), sync_to_cognee=True)
    return MemoryOut(
        id=rec.id,
        memory_type=rec.memory_type,
        scope=rec.scope,
        polarity=rec.polarity,
        source=rec.source,
        confidence=round(float(rec.confidence), 2),
        text=rec.text,
        dish_name=rec.dish_name,
        restaurant_id=rec.restaurant_id,
        restaurant_name=rec.restaurant_name,
        cuisine=rec.cuisine,
        attribute=rec.attribute,
        reason=rec.reason,
        cognee_synced=bool(rec.cognee_data_id),
        created_at=rec.created_at.isoformat(),
        last_confirmed_at=rec.last_confirmed_at.isoformat(),
    )


@router.delete("/profile/memories/{memory_id}")
def delete_single_memory(
    memory_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ok = forget_memory(db, user.id, memory_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Memory not found.")
    return {"id": memory_id, "deleted": True}


@router.delete("/profile/memories")
def clear_all_memories(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    deleted = forget_all_user_memories(db, user.id)
    return {"deleted": deleted, "ok": True}


@router.post("/profile/memories/improve")
async def trigger_memory_improve(user: User = Depends(get_current_user)):
    return await asyncio.to_thread(improve_user_memories, user.id)


@router.get("/profile/memories/graph", response_class=HTMLResponse)
async def get_memory_graph_html(user: User = Depends(get_current_user)):
    try:
        html = await asyncio.to_thread(generate_user_graph_html, user.id)
        return HTMLResponse(content=html)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.post("/agent/feedback")
def agent_feedback(
    payload: FeedbackRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.models.entities import ChatMessageRecord
    from app.tracing import flush_traces, record_score

    val = 1 if payload.value > 0 else 0
    row = (
        db.query(ChatMessageRecord)
        .filter(
            ChatMessageRecord.user_id == user.id,
            ChatMessageRecord.trace_id == payload.trace_id,
        )
        .first()
    )
    if row:
        row.feedback = val
        db.commit()
    ok = record_score(
        payload.trace_id,
        name="user_feedback",
        value=val,
        data_type="BOOLEAN",
        comment=payload.comment or f"user={user.id}",
    )
    flush_traces()
    return {"ok": ok, "trace_id": payload.trace_id, "value": val}


class TtsRequest(BaseModel):
    text: str
    language_code: str = "auto"
    speaker: str | None = None


@router.post("/voice/stt")
async def voice_stt(
    file: UploadFile = File(...),
    language_code: str = Form(default="unknown"),
    user: User = Depends(get_current_user),
):
    """Transcribe English, Hindi, or Hinglish audio via Sarvam Saarika STT."""
    audio_bytes = await file.read()
    return transcribe_audio(
        audio_bytes=audio_bytes,
        filename=file.filename or "recording.webm",
        content_type=file.content_type or "audio/webm",
        language_code=language_code,
    )


@router.post("/voice/tts")
def voice_tts(
    payload: TtsRequest,
    user: User = Depends(get_current_user),
):
    """Synthesize Hinglish/English reply speech via Sarvam Bulbul v3 TTS."""
    return synthesize_speech(
        text=payload.text,
        target_language_code=payload.language_code,
        speaker=payload.speaker,
    )


@router.post("/agent/chat")
def agent_chat(
    payload: AgentChatRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conv = get_or_create_conversation(
        db, user, conversation_id=payload.conversation_id, seed_title=payload.message
    )
    # Prefer DB-enriched working state (exact dish/restaurant IDs, pending_action & rolling summary)
    state = get_session_state_for_agent(db, user, conv.id, limit=12) if payload.conversation_id else None
    history = state["history"] if (state and state["history"]) else payload.history
    session_context = state["session_context"] if state else ""
    pending_action = state["pending_action"] if state else None
    append_message(db, user, conv, role="user", content=payload.message)
    result = run_genie_agent(
        db,
        user,
        payload.message,
        history,
        session_context=session_context,
        pending_action=pending_action,
    )
    append_message(
        db,
        user,
        conv,
        role="assistant",
        content=result.get("reply", ""),
        trace_id=result.get("trace_id"),
        metadata={
            "steps": result.get("steps") or [],
            "dishes": result.get("dishes") or [],
            "pending_action": result.get("pending_action"),
            "warning": result.get("warning"),
            "latency_ms": result.get("latency_ms"),
            "memory": result.get("memory"),
        },
    )
    result["conversation_id"] = conv.id
    result["conversation_title"] = conv.title
    return result


@router.post("/agent/chat/stream")
async def agent_chat_stream(
    payload: AgentChatRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """SSE streaming endpoint emitting tool-call trace steps and final reply (G1)."""

    async def event_gen():
        yield f"event: status\ndata: {json.dumps({'state': 'thinking'})}\n\n"
        conv = get_or_create_conversation(
            db, user, conversation_id=payload.conversation_id, seed_title=payload.message
        )
        state = get_session_state_for_agent(db, user, conv.id, limit=12) if payload.conversation_id else None
        history = state["history"] if (state and state["history"]) else payload.history
        session_context = state["session_context"] if state else ""
        pending_action = state["pending_action"] if state else None
        append_message(db, user, conv, role="user", content=payload.message)
        result = await asyncio.to_thread(
            run_genie_agent,
            db,
            user,
            payload.message,
            history,
            6,
            None,
            session_context,
            pending_action,
        )
        append_message(
            db,
            user,
            conv,
            role="assistant",
            content=result.get("reply", ""),
            trace_id=result.get("trace_id"),
            metadata={
                "steps": result.get("steps") or [],
                "dishes": result.get("dishes") or [],
                "pending_action": result.get("pending_action"),
                "warning": result.get("warning"),
                "latency_ms": result.get("latency_ms"),
                "memory": result.get("memory"),
            },
        )
        result["conversation_id"] = conv.id
        result["conversation_title"] = conv.title
        for step in result.get("steps", []):
            yield f"event: step\ndata: {json.dumps(step, ensure_ascii=False)}\n\n"
            await asyncio.sleep(0.02)
        if result.get("warning"):
            yield f"event: warning\ndata: {json.dumps({'warning': result['warning']})}\n\n"
        yield f"event: done\ndata: {json.dumps(result, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.get("/orders/{order_id}/stream")
async def stream_order_status(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """SSE live order tracking stream (G3) reading persisted Neon status."""
    order = db.query(Order).filter(Order.id == order_id, Order.user_id == user.id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")

    async def gen():
        last_status = None
        for _ in range(30):
            db.expire_all()
            current = (
                db.query(Order).filter(Order.id == order_id, Order.user_id == user.id).first()
            )
            if not current:
                break
            if current.status != last_status:
                last_status = current.status
                yield f"event: status\ndata: {json.dumps(serialize_order(current))}\n\n"
            if current.status in ("DELIVERED", "CANCELLED"):
                break
            await asyncio.sleep(5)

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.post("/orders/{order_id}/advance")
def advance_order_status(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = db.query(Order).filter(Order.id == order_id, Order.user_id == user.id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if order.status == "CANCELLED":
        raise HTTPException(status_code=400, detail="Cannot advance a cancelled order.")
    if order.status not in ORDER_LIFECYCLE:
        raise HTTPException(status_code=400, detail=f"Unknown status '{order.status}'.")
    idx = ORDER_LIFECYCLE.index(order.status)
    if idx < len(ORDER_LIFECYCLE) - 1:
        order.status = ORDER_LIFECYCLE[idx + 1]
        db.add(
            OrderEvent(
                id=f"ev_{uuid.uuid4().hex[:16]}",
                order_id=order.id,
                status=order.status,
                payload={"source": "simulator"},
            )
        )
        db.commit()
        db.refresh(order)
    return serialize_order(order)
