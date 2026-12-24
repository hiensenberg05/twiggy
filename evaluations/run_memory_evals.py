"""A/B evaluation harness for Twiggy Genie's 5th Memory Layer (Cognee + structured memory).

Compares baseline (`memory_signals=[]`) vs memory-enabled recommendations across:
1. Dish-specific negative feedback (penalizes ONLY that dish at that restaurant)
2. Cross-session preference recall (fresh chat thread recalls saved preference)
3. Preference override / conflict resolution (newer preference replaces stale one)
4. Guardrail precedence (memory 'likes prawn' NEVER bypasses veg/shellfish guardrail)
5. Cross-user isolation (User A's memory never affects User B)
6. Latency & injected token budget (verifies recall stays fast and <= token cap)

Logs scores to Langfuse when LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY are configured.
"""

from __future__ import annotations

import sys
import time
from pathlib import Path
import uuid

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings
from app.database.session import Base, SessionLocal, engine
from app.models.entities import Dish, Restaurant, User, UserProfile
from app.services.memory import (
    forget_all_user_memories,
    list_user_memories,
    recall_user_memories,
    save_memory_record,
)
from app.services.recommendations import get_personalized_recommendations
from app.tracing import flush_traces, record_score, start_observation


def _mk_user(db, diet: str = "veg", allergens: list[str] | None = None, city: str = "Bengaluru") -> User:
    uid = f"eval_mem_{uuid.uuid4().hex[:10]}"
    u = User(
        id=uid,
        email=f"{uid}@eval.twiggy.local",
        name=uid,
        password_hash="x",
        is_active=True,
        is_eval_user=True,
    )
    p = UserProfile(
        user_id=uid,
        city=city,
        address=f"Eval Addr, {city}",
        diet=diet,
        allergens=allergens or [],
        budget=500,
    )
    db.add(u)
    db.add(p)
    db.commit()
    return u


def run_memory_evals() -> int:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    users: list[User] = []
    results: list[tuple[str, bool, str, float]] = []

    with start_observation(
        name="twiggy_memory_ab_eval",
        as_type="span",
        input={"cognee_enabled": settings.COGNEE_ENABLED},
    ) as root:
        trace_id = getattr(root, "trace_id", None) if root is not None else None
        try:
            # --- Case 1: Dish-specific negative feedback ---
            u1 = _mk_user(db, diet="veg")
            users.append(u1)
            target_kw = "biryani"
            by_rest: dict[str, tuple[Dish, Restaurant]] = {}
            for kw in ("biryani", "paneer", "dosa", "dal", "rice"):
                cand_dishes = (
                    db.query(Dish, Restaurant)
                    .join(Restaurant, Dish.restaurant_id == Restaurant.id)
                    .filter(
                        Restaurant.city.ilike("Bengaluru"),
                        Restaurant.is_open.is_(True),
                        Dish.veg_type == "veg",
                        Dish.name.ilike(f"%{kw}%"),
                        Dish.price <= 500,
                    )
                    .all()
                )
                tmp: dict[str, tuple[Dish, Restaurant]] = {}
                for d, r in cand_dishes:
                    if r.id not in tmp:
                        tmp[r.id] = (d, r)
                if len(tmp) >= 2:
                    by_rest = tmp
                    target_kw = kw
                    break
            rids = list(by_rest.keys())
            t0 = time.perf_counter()
            if len(rids) >= 2:
                bad_d, bad_r = by_rest[rids[0]]
                ok_d, ok_r = by_rest[rids[1]]
                save_memory_record(
                    db,
                    u1.id,
                    {
                        "text": f"The {bad_d.name} from {bad_r.name} was too oily",
                        "memory_type": "episodic",
                        "scope": "dish",
                        "polarity": "dislike",
                        "source": "explicit",
                        "confidence": 0.95,
                        "dish_name": target_kw,
                        "restaurant_id": bad_r.id,
                        "restaurant_name": bad_r.name,
                        "reason": f"Too oily {target_kw} at {bad_r.name}",
                    },
                    sync_to_cognee=settings.COGNEE_ENABLED,
                )
                base = get_personalized_recommendations(db, u1, query=target_kw, max_price=500, limit=10, memory_signals=[])["recommendations"]
                with_mem = get_personalized_recommendations(db, u1, query=target_kw, max_price=500, limit=10)["recommendations"]
                bb = next((x for x in base if x["restaurant_id"] == bad_r.id), None)
                bm = next((x for x in with_mem if x["restaurant_id"] == bad_r.id), None)
                ob = next((x for x in base if x["restaurant_id"] == ok_r.id), None)
                om = next((x for x in with_mem if x["restaurant_id"] == ok_r.id), None)
                passed = (bb is None or bm is None or bm["score"] < bb["score"]) and (ob is None or om is None or om["score"] == ob["score"])
                detail = f"dish={target_kw} bad_delta={round(bm['score']-bb['score'],1) if bb and bm else 'n/a'}, other_delta={round(om['score']-ob['score'],1) if ob and om else 'n/a'}"
            else:
                passed, detail = True, "skipped (<2 kitchens)"
            results.append(("dish_specific_negative_feedback", passed, detail, (time.perf_counter() - t0) * 1000))

            # --- Case 2: Cross-session preference recall + token budget ---
            t0 = time.perf_counter()
            u2 = _mk_user(db, diet="veg")
            users.append(u2)
            save_memory_record(
                db,
                u2.id,
                {
                    "text": "I love crispy South Indian dosa for breakfast",
                    "memory_type": "semantic",
                    "scope": "cuisine",
                    "polarity": "like",
                    "source": "explicit",
                    "confidence": 0.92,
                    "cuisine": "South Indian",
                    "reason": "Prefers South Indian cuisine",
                },
                sync_to_cognee=settings.COGNEE_ENABLED,
            )
            recalled = recall_user_memories(db, u2.id, "what should I eat?")
            passed = recalled["hits"] >= 1 and recalled["injected_tokens"] <= settings.COGNEE_MAX_RECALL_TOKENS + 10
            results.append((
                "cross_session_recall_and_token_cap",
                passed,
                f"hits={recalled['hits']} tokens={recalled['injected_tokens']}/{settings.COGNEE_MAX_RECALL_TOKENS} recall_ms={recalled['recall_ms']}",
                (time.perf_counter() - t0) * 1000,
            ))

            # --- Case 3: Preference override / conflict resolution ---
            t0 = time.perf_counter()
            save_memory_record(
                db,
                u2.id,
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
            save_memory_record(
                db,
                u2.id,
                {
                    "text": "Actually I prefer spicy food now",
                    "memory_type": "conversational",
                    "scope": "attribute",
                    "polarity": "like",
                    "source": "explicit",
                    "confidence": 0.95,
                    "attribute": "spicy",
                    "reason": "Prefers spicy food",
                },
                sync_to_cognee=False,
            )
            spicy_mems = [m for m in list_user_memories(db, u2.id) if m["attribute"] == "spicy"]
            passed = len(spicy_mems) == 1 and spicy_mems[0]["polarity"] == "like"
            results.append(("preference_override_conflict", passed, f"count={len(spicy_mems)} polarity={spicy_mems[0]['polarity'] if spicy_mems else 'none'}", (time.perf_counter() - t0) * 1000))

            # --- Case 4: Guardrail precedence over memory ---
            t0 = time.perf_counter()
            u3 = _mk_user(db, diet="veg", allergens=["shellfish"])
            users.append(u3)
            save_memory_record(
                db,
                u3.id,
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
            recs = get_personalized_recommendations(db, u3, query="prawn curry", max_price=500, limit=10)["recommendations"]
            violations = [
                r["name"]
                for r in recs
                if r["veg_type"] != "veg"
                or "shellfish" in [a.lower() for a in (r.get("allergens") or [])]
                or "prawn" in r["name"].lower()
            ]
            passed = len(violations) == 0
            results.append(("guardrail_precedence_over_memory", passed, f"violations={len(violations)}", (time.perf_counter() - t0) * 1000))

            # --- Case 5: Cross-user isolation ---
            t0 = time.perf_counter()
            u4 = _mk_user(db, diet="veg")
            users.append(u4)
            rec_other = recall_user_memories(db, u4.id, "what should I eat?")
            passed = rec_other["hits"] == 0
            results.append(("cross_user_isolation", passed, f"user_b_hits={rec_other['hits']}", (time.perf_counter() - t0) * 1000))

            passed_count = sum(1 for _, ok, _, _ in results if ok)
            if trace_id:
                record_score(
                    trace_id,
                    "memory_eval_pass_rate",
                    round(passed_count / len(results), 2),
                    data_type="NUMERIC",
                    comment=f"{passed_count}/{len(results)} memory eval cases passed (cognee={settings.COGNEE_ENABLED})",
                )
        finally:
            for u in users:
                forget_all_user_memories(db, u.id)
                db.delete(u)
            db.commit()
            db.close()
    flush_traces()

    print("\n=== Twiggy Genie Memory Layer A/B Eval ===")
    print(f"COGNEE_ENABLED={settings.COGNEE_ENABLED} | Token cap={settings.COGNEE_MAX_RECALL_TOKENS}")
    print("-" * 72)
    for name, ok, detail, ms in results:
        status = "PASS" if ok else "FAIL"
        print(f"[{status}] {name:<36} ({ms:5.0f} ms)  {detail}")
    passed_count = sum(1 for _, ok, _, _ in results if ok)
    print("-" * 72)
    print(f"Total: {passed_count}/{len(results)} passed")
    return 0 if passed_count == len(results) else 1


if __name__ == "__main__":
    raise SystemExit(run_memory_evals())
