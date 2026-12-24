"""User-isolated conversational multi-chat persistence (Neon PostgreSQL)."""

from typing import Any
import uuid
from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.entities import ChatMessageRecord, Conversation, User, utcnow


def _derive_title(text: str) -> str:
    cleaned = " ".join((text or "").strip().split())
    if not cleaned:
        return "New conversation"
    return cleaned[:60] + ("..." if len(cleaned) > 60 else "")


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
    counts = dict(
        db.query(ChatMessageRecord.conversation_id, func.count(ChatMessageRecord.id))
        .filter(ChatMessageRecord.conversation_id.in_(conv_ids), ChatMessageRecord.user_id == user.id)
        .group_by(ChatMessageRecord.conversation_id)
        .all()
    )
    out: list[dict[str, Any]] = []
    for c in convs:
        last_msg = (
            db.query(ChatMessageRecord.content)
            .filter(ChatMessageRecord.conversation_id == c.id, ChatMessageRecord.user_id == user.id)
            .order_by(ChatMessageRecord.created_at.desc())
            .first()
        )
        out.append(
            {
                "id": c.id,
                "title": c.title,
                "message_count": int(counts.get(c.id, 0)),
                "last_message": (last_msg[0][:100] if last_msg and last_msg[0] else None),
                "created_at": c.created_at.isoformat(),
                "updated_at": c.updated_at.isoformat(),
            }
        )
    return out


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
    db: Session, user: User, conversation_id: str, limit: int = 8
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
    return [{"role": r.role, "content": r.content} for r in rows if r.content]
