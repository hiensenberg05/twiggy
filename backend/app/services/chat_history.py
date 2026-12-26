"""User-isolated conversational multi-chat persistence (Neon PostgreSQL)."""

import re
from typing import Any
import uuid
from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.entities import ChatMessageRecord, Conversation, User, utcnow

_COMPACT_CONTENT_MAX = 480
_SUMMARY_MAX_CHARS = 360


def _derive_title(text: str) -> str:
    cleaned = " ".join((text or "").strip().split())
    if not cleaned:
        return "New conversation"
    return cleaned[:60] + ("..." if len(cleaned) > 60 else "")


def _compact_dish_tag(dishes: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for d in (dishes or [])[:4]:
        did = d.get("id") or d.get("dish_id")
        name = d.get("name")
        if not did or not name:
            continue
        rid = d.get("restaurant_id") or ""
        rname = d.get("restaurant_name") or ""
        price = d.get("price")
        rest_bit = f" @ {rid} {rname}".strip() if (rid or rname) else ""
        price_bit = f" ₹{price}" if price is not None else ""
        parts.append(f"{did} {name}{(' (' + rest_bit + price_bit + ')') if (rest_bit or price_bit) else ''}")
    return f"[Shown dishes: {'; '.join(parts)}]" if parts else ""


def extract_pending_action(reply_text: str, dishes: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Detect when Genie asks to confirm adding a specific dish so the next 'yes' resolves cleanly."""
    reply = (reply_text or "").strip()
    if not reply:
        return None
    asks_add = bool(
        re.search(
            r"would\s+you\s+like\s+(?:me\s+)?to\s+add|shall\s+i\s+add|want\s+me\s+to\s+add|"
            r"add\s+.*\s+to\s+your\s+cart\?|reply\s+[\"']?yes[\"']?\s+to\s+add",
            reply,
            re.IGNORECASE,
        )
    )
    if not asks_add:
        return None
    reply_low = reply.lower()
    for d in dishes or []:
        name = str(d.get("name") or "")
        base = re.sub(r"\s*\([^)]+\)\s*$", "", name).strip().lower()
        if (name and name.lower() in reply_low) or (len(base) >= 4 and base in reply_low):
            return {
                "action": "confirm_add",
                "dish_id": d.get("id") or d.get("dish_id"),
                "dish_name": name,
                "restaurant_id": d.get("restaurant_id"),
                "restaurant_name": d.get("restaurant_name"),
                "price": d.get("price"),
            }
    return None


def _format_message_for_agent(row: ChatMessageRecord) -> dict[str, str]:
    content = (row.content or "").strip()
    if row.role == "assistant" and len(content) > _COMPACT_CONTENT_MAX:
        content = content[:_COMPACT_CONTENT_MAX].rsplit(" ", 1)[0] + "..."
    meta = row.metadata_json or {}
    if row.role == "assistant":
        dish_tag = _compact_dish_tag(meta.get("dishes") or [])
        if dish_tag:
            content = f"{content}\n{dish_tag}" if content else dish_tag
        pa = meta.get("pending_action")
        if isinstance(pa, dict) and pa.get("action") == "confirm_add" and pa.get("dish_id"):
            pa_tag = (
                f"[Pending confirmation: add {pa['dish_id']} {pa.get('dish_name', '')}"
                f" @ {pa.get('restaurant_id') or ''} {pa.get('restaurant_name') or ''}]".strip()
            )
            content = f"{content}\n{pa_tag}"
    return {"role": row.role, "content": content}


def _summarize_older_messages(rows: list[ChatMessageRecord]) -> str:
    """Zero-LLM compact rolling summary of older turns beyond the sliding window."""
    if not rows:
        return ""
    user_notes: list[str] = []
    seen_dishes: list[str] = []
    seen_dish_ids: set[str] = set()
    for r in rows:
        if r.role == "user" and r.content:
            snippet = " ".join(r.content.strip().split())
            # Keep meaningful user turns (skip pure greetings / 'yes' / 'ok')
            if len(snippet) >= 10 and snippet.lower() not in ("yes confirm", "ok", "okay", "thanks", "hello", "hi"):
                user_notes.append(snippet[:90])
        elif r.role == "assistant":
            for d in (r.metadata_json or {}).get("dishes") or []:
                did = d.get("id") or d.get("dish_id")
                if did and did not in seen_dish_ids and len(seen_dishes) < 5:
                    seen_dish_ids.add(did)
                    seen_dishes.append(f"{did}:{d.get('name', '')}")
    bits: list[str] = []
    if user_notes:
        bits.append("Earlier user requests: " + " | ".join(user_notes[-4:]))
    if seen_dishes:
        bits.append("Earlier shown dishes: " + ", ".join(seen_dishes))
    summary = " ; ".join(bits).strip()
    if len(summary) > _SUMMARY_MAX_CHARS:
        summary = summary[:_SUMMARY_MAX_CHARS].rsplit(" ", 1)[0] + "..."
    return summary


def create_conversation(
    db: Session, user: User, title: str = "New conversation"
) -> Conversation:
    conv = Conversation(
        id=f"conv_{uuid.uuid4().hex[:16]}",
        user_id=user.id,
        title=_derive_title(title),
    )
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return conv


def get_or_create_conversation(
    db: Session, user: User, conversation_id: str | None = None, seed_title: str = "New conversation"
) -> Conversation:
    if conversation_id:
        conv = (
            db.query(Conversation)
            .filter(Conversation.id == conversation_id, Conversation.user_id == user.id)
            .first()
        )
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        return conv
    return create_conversation(db, user, title=seed_title)


def list_conversations(db: Session, user: User, limit: int = 50) -> list[dict[str, Any]]:
    convs = (
        db.query(Conversation)
        .filter(Conversation.user_id == user.id)
        .order_by(Conversation.updated_at.desc())
        .limit(limit)
        .all()
    )
    if not convs:
        return []
    conv_ids = [c.id for c in convs]
    # Single aggregate query (eliminates N+1 remote Neon round trips — drops 4.5s -> ~300ms!)
    counts = dict(
        db.query(ChatMessageRecord.conversation_id, func.count(ChatMessageRecord.id))
        .filter(ChatMessageRecord.conversation_id.in_(conv_ids), ChatMessageRecord.user_id == user.id)
        .group_by(ChatMessageRecord.conversation_id)
        .all()
    )
    return [
        {
            "id": c.id,
            "title": c.title,
            "message_count": int(counts.get(c.id, 0)),
            "last_message": None,
            "created_at": c.created_at.isoformat(),
            "updated_at": c.updated_at.isoformat(),
        }
        for c in convs
    ]


def get_conversation_messages(
    db: Session, user: User, conversation_id: str, limit: int = 100
) -> list[dict[str, Any]]:
    conv = (
        db.query(Conversation)
        .filter(Conversation.id == conversation_id, Conversation.user_id == user.id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    rows = (
        db.query(ChatMessageRecord)
        .filter(
            ChatMessageRecord.conversation_id == conv.id,
            ChatMessageRecord.user_id == user.id,
        )
        .order_by(ChatMessageRecord.created_at.asc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": m.id,
            "conversation_id": m.conversation_id,
            "role": m.role,
            "content": m.content,
            "trace_id": m.trace_id,
            "feedback": m.feedback,
            "metadata": m.metadata_json or {},
            "created_at": m.created_at.isoformat(),
        }
        for m in rows
    ]


def append_message(
    db: Session,
    user: User,
    conversation: Conversation,
    role: str,
    content: str,
    trace_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> ChatMessageRecord:
    msg = ChatMessageRecord(
        id=f"msg_{uuid.uuid4().hex[:16]}",
        conversation_id=conversation.id,
        user_id=user.id,
        role=role,
        content=content,
        trace_id=trace_id,
        metadata_json=metadata or {},
    )
    if role == "user" and conversation.title == "New conversation":
        conversation.title = _derive_title(content)
    conversation.updated_at = utcnow()
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return msg


def delete_conversation(db: Session, user: User, conversation_id: str) -> dict[str, Any]:
    conv = (
        db.query(Conversation)
        .filter(Conversation.id == conversation_id, Conversation.user_id == user.id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    db.delete(conv)
    db.commit()
    return {"id": conversation_id, "deleted": True}


def get_recent_history_for_agent(
    db: Session, user: User, conversation_id: str, limit: int = 12
) -> list[dict[str, str]]:
    rows = (
        db.query(ChatMessageRecord)
        .filter(
            ChatMessageRecord.conversation_id == conversation_id,
            ChatMessageRecord.user_id == user.id,
            ChatMessageRecord.role.in_(["user", "assistant"]),
        )
        .order_by(ChatMessageRecord.created_at.desc())
        .limit(limit)
        .all()
    )
    rows.reverse()
    return [_format_message_for_agent(r) for r in rows if r.content]


def get_session_state_for_agent(
    db: Session, user: User, conversation_id: str, limit: int = 12
) -> dict[str, Any]:
    """Load enriched recent history + rolling summary + last pending_action in ONE query."""
    all_rows = (
        db.query(ChatMessageRecord)
        .filter(
            ChatMessageRecord.conversation_id == conversation_id,
            ChatMessageRecord.user_id == user.id,
            ChatMessageRecord.role.in_(["user", "assistant"]),
        )
        .order_by(ChatMessageRecord.created_at.asc())
        .all()
    )
    if not all_rows:
        return {"history": [], "session_context": "", "pending_action": None}
    older = all_rows[:-limit] if len(all_rows) > limit else []
    recent = all_rows[-limit:]
    pending_action: dict[str, Any] | None = None
    for r in reversed(recent):
        if r.role == "assistant":
            pa = (r.metadata_json or {}).get("pending_action")
            if isinstance(pa, dict) and pa.get("action"):
                pending_action = pa
            break
    return {
        "history": [_format_message_for_agent(r) for r in recent if r.content],
        "session_context": _summarize_older_messages(older),
        "pending_action": pending_action,
    }
