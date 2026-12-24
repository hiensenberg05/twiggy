"""Comprehensive tests for multi-chat history, Cognee memory adapter, edge cases & isolation."""

from datetime import datetime, timedelta, timezone
import sys
from pathlib import Path

import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings
from app.database.session import Base, SessionLocal, engine
from app.models.entities import Dish, Restaurant, User, UserMemoryRecord, UserProfile
from app.services.chat_history import (
    append_message,
    create_conversation,
    delete_conversation,
    get_conversation_messages,
    list_conversations,
)
from app.services.memory import (
    _recency_decay,
    extract_memory_signals_for_user,
    extract_preference_candidates,
    forget_all_user_memories,
    forget_memory,
    list_user_memories,
    recall_user_memories,
    save_memory_record,
    user_dataset_name,
)
from app.services.recommendations import get_personalized_recommendations


def _make_test_user(db, uid: str, diet: str = "veg", allergens: list[str] | None = None, city: str = "Bengaluru") -> User:
    existing = db.query(User).filter(User.id == uid).first()
    if existing:
        db.delete(existing)
        db.commit()
    user = User(
        id=uid,
        email=f"{uid}@test.twiggy.local",
        name=f"Test {uid}",
        password_hash="x",
        is_active=True,
        is_eval_user=True,
    )
    profile = UserProfile(
        user_id=uid,
        city=city,
        address=f"Test Addr, {city}",
        diet=diet,
        allergens=allergens or [],
        budget=500,
    )
    db.add(user)
    db.add(profile)
    db.commit()
    return user


@pytest.fixture()
def db():
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


def test_user_dataset_isolation_namespace():
    assert user_dataset_name("usr_abc123") == "twiggy_user_usr_abc123"
    assert user_dataset_name("usr-1; DROP TABLE") == "twiggy_user_usr_1__DROP_TABLE"
    assert user_dataset_name("usr_a") != user_dataset_name("usr_b")


def test_multi_chat_history_crud_and_cross_user_isolation(db):
    ua = _make_test_user(db, "mem_test_chat_a")
    ub = _make_test_user(db, "mem_test_chat_b")
    try:
        c1 = create_conversation(db, ua, title="Lunch chat")
        append_message(db, ua, c1, "user", "Show me spicy veg under 300")
        append_message(db, ua, c1, "assistant", "Here are spicy veg picks.", trace_id="tr_1")

        # User A sees their chat & messages
        convs_a = list_conversations(db, ua)
        assert len(convs_a) == 1
        assert convs_a[0]["id"] == c1.id
        assert convs_a[0]["message_count"] == 2
        msgs_a = get_conversation_messages(db, ua, c1.id)
        assert len(msgs_a) == 2

        # User B CANNOT see or read or delete User A's chat
        assert list_conversations(db, ub) == []
        with pytest.raises(Exception):
            get_conversation_messages(db, ub, c1.id)
        with pytest.raises(Exception):
            delete_conversation(db, ub, c1.id)

        # User A can delete their own chat
        res = delete_conversation(db, ua, c1.id)
        assert res["deleted"] is True
        assert list_conversations(db, ua) == []
    finally:
        db.delete(ua)
        db.delete(ub)
        db.commit()


def test_heuristic_extraction_and_transactional_skip(db):
    # Transactional / greeting turns must be skipped
    assert extract_preference_candidates(db, "hi") == []
    assert extract_preference_candidates(db, "yes confirm") == []
    assert extract_preference_candidates(db, "preview order") == []
    assert extract_preference_candidates(db, "track order") == []

    # Dish-specific negative feedback
    cands = extract_preference_candidates(db, "The biryani from Royal Spice was too oily")
    assert len(cands) == 1
    assert cands[0]["memory_type"] == "episodic"
    assert cands[0]["scope"] == "dish"
    assert cands[0]["polarity"] == "dislike"
    assert cands[0]["dish_name"] == "biryani"
    assert "royal spice" in (cands[0]["restaurant_name"] or "").lower()

    # Hinglish preference
    hing = extract_preference_candidates(db, "Mujhe crispy dosa bahut pasand hai")
    assert len(hing) == 1
    assert hing[0]["polarity"] == "like"
    assert hing[0]["dish_name"] == "dosa"


def test_deduplication_and_conflict_override(db):
    u = _make_test_user(db, "mem_test_conflict")
    try:
        m1 = save_memory_record(
            db,
            u.id,
            {
                "text": "I dislike spicy food",
                "memory_type": "conversational",
                "scope": "attribute",
                "polarity": "dislike",
                "source": "explicit",
                "confidence": 0.85,
                "attribute": "spicy",
                "reason": "Avoids spicy food",
            },
            sync_to_cognee=False,
        )
        # Duplicate same polarity -> keeps 1 row and raises confidence
        m2 = save_memory_record(
            db,
            u.id,
            {
                "text": "I really avoid spicy food",
                "memory_type": "conversational",
                "scope": "attribute",
                "polarity": "dislike",
                "source": "explicit",
                "confidence": 0.95,
                "attribute": "spicy",
                "reason": "Avoids spicy food",
            },
            sync_to_cognee=False,
        )
        assert m1.id == m2.id
        assert len(list_user_memories(db, u.id)) == 1
        assert m2.confidence == pytest.approx(0.95, abs=0.01)

        # Contradicting polarity -> forgets stale row and replaces with new one
        m3 = save_memory_record(
            db,
            u.id,
            {
                "text": "Actually I love spicy food now",
                "memory_type": "conversational",
                "scope": "attribute",
                "polarity": "like",
                "source": "explicit",
                "confidence": 0.92,
                "attribute": "spicy",
                "reason": "Prefers spicy food",
            },
            sync_to_cognee=False,
        )
        mems = list_user_memories(db, u.id)
        assert len(mems) == 1
        assert mems[0]["id"] == m3.id
        assert mems[0]["polarity"] == "like"
    finally:
        forget_all_user_memories(db, u.id)
        db.delete(u)
        db.commit()


def test_dish_specific_negative_feedback_and_guardrail_precedence(db):
    u = _make_test_user(db, "mem_test_recs", diet="veg", allergens=["shellfish"], city="Bengaluru")
    try:
        # Find two open Bengaluru restaurants serving biryani
        biryani_dishes = (
            db.query(Dish, Restaurant)
            .join(Restaurant, Dish.restaurant_id == Restaurant.id)
            .filter(
                Restaurant.city.ilike("Bengaluru"),
                Restaurant.is_open.is_(True),
                Dish.veg_type == "veg",
                Dish.name.ilike("%biryani%"),
                Dish.price <= 500,
            )
            .all()
        )
        by_rest: dict[str, tuple[Dish, Restaurant]] = {}
        for d, r in biryani_dishes:
            if r.id not in by_rest:
                by_rest[r.id] = (d, r)
        if len(by_rest) >= 2:
            rest_ids = list(by_rest.keys())
            bad_dish, bad_rest = by_rest[rest_ids[0]]
            other_dish, other_rest = by_rest[rest_ids[1]]

            save_memory_record(
                db,
                u.id,
                {
                    "text": f"The {bad_dish.name} from {bad_rest.name} was too oily",
                    "memory_type": "episodic",
                    "scope": "dish",
                    "polarity": "dislike",
                    "source": "explicit",
                    "confidence": 0.95,
                    "dish_name": "biryani",
                    "restaurant_id": bad_rest.id,
                    "restaurant_name": bad_rest.name,
                    "reason": f"Too oily biryani at {bad_rest.name}",
                },
                sync_to_cognee=False,
            )

            # Baseline without memory vs with memory
            base_recs = get_personalized_recommendations(
                db, u, query="biryani", max_price=500, limit=10, memory_signals=[]
            )["recommendations"]
            mem_recs = get_personalized_recommendations(
                db, u, query="biryani", max_price=500, limit=10
            )["recommendations"]

            bad_base = next((x for x in base_recs if x["restaurant_id"] == bad_rest.id), None)
            bad_mem = next((x for x in mem_recs if x["restaurant_id"] == bad_rest.id), None)
            other_base = next((x for x in base_recs if x["restaurant_id"] == other_rest.id), None)
            other_mem = next((x for x in mem_recs if x["restaurant_id"] == other_rest.id), None)

            if bad_base and bad_mem:
                assert bad_mem["score"] < bad_base["score"]
            if other_base and other_mem:
                # Other restaurant's biryani MUST NOT be penalized!
                assert other_mem["score"] == other_base["score"]

        # Guardrail precedence: liking prawn curry MUST NEVER override veg + shellfish guardrail
        save_memory_record(
            db,
            u.id,
            {
                "text": "I really love prawn curry",
                "memory_type": "semantic",
                "scope": "dish",
                "polarity": "like",
                "source": "explicit",
                "confidence": 1.0,
                "dish_name": "prawn",
                "reason": "Likes prawn curry",
            },
            sync_to_cognee=False,
        )
        safe_recs = get_personalized_recommendations(db, u, query="prawn curry", max_price=500, limit=10)
        for item in safe_recs["recommendations"]:
            assert item["veg_type"] == "veg"
            assert "shellfish" not in [a.lower() for a in (item.get("allergens") or [])]
            assert "prawn" not in item["name"].lower()
    finally:
        forget_all_user_memories(db, u.id)
        db.delete(u)
        db.commit()


def test_cross_user_memory_isolation_and_forget(db):
    ua = _make_test_user(db, "mem_test_iso_a")
    ub = _make_test_user(db, "mem_test_iso_b")
    try:
        rec = save_memory_record(
            db,
            ua.id,
            {
                "text": "I love South Indian dosa",
                "memory_type": "semantic",
                "scope": "cuisine",
                "polarity": "like",
                "source": "explicit",
                "confidence": 0.9,
                "cuisine": "South Indian",
                "reason": "Prefers South Indian cuisine",
            },
            sync_to_cognee=False,
        )
        assert len(list_user_memories(db, ua.id)) == 1
        assert list_user_memories(db, ub.id) == []
        assert extract_memory_signals_for_user(db, ub.id) == []

        # User B cannot forget User A's memory
        assert forget_memory(db, ub.id, rec.id) is False
        assert len(list_user_memories(db, ua.id)) == 1

        # Recall stays capped & isolated
        recalled_a = recall_user_memories(db, ua.id, "dinner")
        recalled_b = recall_user_memories(db, ub.id, "dinner")
        assert recalled_a["hits"] == 1
        assert recalled_a["injected_tokens"] <= settings.COGNEE_MAX_RECALL_TOKENS + 10
        assert recalled_b["hits"] == 0

        # User A can forget own memory
        assert forget_memory(db, ua.id, rec.id) is True
        assert list_user_memories(db, ua.id) == []
    finally:
        forget_all_user_memories(db, ua.id)
        forget_all_user_memories(db, ub.id)
        db.delete(ua)
        db.delete(ub)
        db.commit()


def test_recency_decay_favors_recent_memory():
    now = datetime.now(timezone.utc)
    fresh = _recency_decay(now)
    month_old = _recency_decay(now - timedelta(days=30))
    assert fresh > 0.95
    assert 0.45 <= month_old <= 0.55
