"""20-persona weight calibration A/B benchmark + Cognee slot A/B test.

Tests:
1. Weight presets across 20 diverse personas (6 cities, 4 diets, varied allergies):
   - Baseline (no memory)
   - Conservative (+4/+6 / -6/-6)
   - Current      (+6/+10 / -8/-12)
   - Strong       (+12/+14 / -16/-18)
2. Query-aware retrieval check (breakfast vs dinner memories)
3. LLM-assisted extraction fallback check ('last time that curry gave me acidity')
4. Cognee reserved-slot A/B test (reserve_cognee_slot=False vs True on live graph)

Pushes summary metrics to Langfuse via record_score().
"""

from __future__ import annotations

import math
import sys
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import settings
from app.database.session import Base, SessionLocal, engine
from app.models.entities import User, UserProfile
from app.services.memory import (
    extract_preference_candidates,
    extract_preference_candidates_with_llm,
    forget_all_user_memories,
    recall_user_memories,
    save_memory_record,
)
from app.services.recommendations import get_personalized_recommendations
from app.tracing import flush_traces, record_score, start_observation

PRESETS = [
    ("Conservative", {"like_dish": 6.0, "dislike_dish": -6.0, "like_rest": 4.0, "dislike_rest": -6.0, "like_cuis": 4.0, "dislike_cuis": -6.0, "like_attr": 4.0, "dislike_attr": -6.0}),
    ("Current",      {"like_dish": 10.0, "dislike_dish": -12.0, "like_rest": 6.0, "dislike_rest": -8.0, "like_cuis": 6.0, "dislike_cuis": -8.0, "like_attr": 6.0, "dislike_attr": -8.0}),
    ("Strong",       {"like_dish": 14.0, "dislike_dish": -18.0, "like_rest": 10.0, "dislike_rest": -14.0, "like_cuis": 12.0, "dislike_cuis": -16.0, "like_attr": 12.0, "dislike_attr": -16.0}),
]

CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]
DIETS = ["veg", "nonveg", "eggetarian", "jain"]

TEMPLATES = [
    ("I love crispy dosa and South Indian food", ("dosa", "idli", "vada", "south indian")),
    ("I love biryani and quick delivery", ("biryani", "pulao")),
    ("I love Chinese food and crispy noodles", ("noodles", "fried rice", "manchurian", "chinese")),
    ("I love North Indian food and dal", ("north indian", "dal", "paneer", "naan", "tikka")),
    ("I love healthy food and light meals", ("healthy", "salad", "khichdi", "idli", "soup", "dal")),
    ("I love sweet desserts", ("gulab", "rasmalai", "brownie", "custard", "desserts")),
    ("I love quick delivery and spicy food", ("spicy", "masala", "chilli", "biryani", "tikka")),
    ("I love mild food and quick delivery", ("idli", "dosa", "dal", "khichdi", "healthy")),
]


def _apply_weights(w: dict[str, float]) -> None:
    settings.MEMORY_WEIGHT_DISH_LIKE = w["like_dish"]
    settings.MEMORY_WEIGHT_DISH_DISLIKE = w["dislike_dish"]
    settings.MEMORY_WEIGHT_RESTAURANT_LIKE = w["like_rest"]
    settings.MEMORY_WEIGHT_RESTAURANT_DISLIKE = w["dislike_rest"]
    settings.MEMORY_WEIGHT_CUISINE_LIKE = w["like_cuis"]
    settings.MEMORY_WEIGHT_CUISINE_DISLIKE = w["dislike_cuis"]
    settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE = w["like_attr"]
    settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE = w["dislike_attr"]


def _has_hit3(recs: list[dict], terms: tuple[str, ...]) -> bool:
    for r in recs[:3]:
        hay = f"{r['name']} {r['cuisine']} {r['restaurant_name']}".lower()
        if any(t in hay for t in terms):
            return True
    return False


def main() -> int:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    orig_weights = {
        "like_dish": settings.MEMORY_WEIGHT_DISH_LIKE,
        "dislike_dish": settings.MEMORY_WEIGHT_DISH_DISLIKE,
        "like_rest": settings.MEMORY_WEIGHT_RESTAURANT_LIKE,
        "dislike_rest": settings.MEMORY_WEIGHT_RESTAURANT_DISLIKE,
        "like_cuis": settings.MEMORY_WEIGHT_CUISINE_LIKE,
        "dislike_cuis": settings.MEMORY_WEIGHT_CUISINE_DISLIKE,
        "like_attr": settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE,
        "dislike_attr": settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE,
    }

    personas: list[tuple[User, tuple[str, ...]]] = []
    with start_observation(name="twiggy_20persona_calibration", as_type="span", input={"personas": 20}) as root:
        trace_id = getattr(root, "trace_id", None) if root is not None else None
        try:
            for i in range(20):
                uid = f"eval_cal_{uuid.uuid4().hex[:8]}"
                city = CITIES[i % len(CITIES)]
                diet = DIETS[i % len(DIETS)]
                pref_msg, terms = TEMPLATES[i % len(TEMPLATES)]
                u = User(id=uid, email=f"{uid}@eval.twiggy.local", name=f"Persona {i+1}", password_hash="x", is_active=True, is_eval_user=True)
                prof = UserProfile(user_id=uid, city=city, address=f"Addr {i}, {city}", diet=diet, allergens=["peanut"] if i % 3 == 0 else [], budget=450)
                db.add(u)
                db.add(prof)
                db.commit()
                for c in extract_preference_candidates(db, pref_msg):
                    save_memory_record(db, uid, c, sync_to_cognee=False)
                personas.append((u, terms))

            # Baseline Hit@3 (no memory)
            base_hits = sum(
                1 for u, terms in personas
                if _has_hit3(get_personalized_recommendations(db, u, query="", max_price=450, limit=5, memory_signals=[])["recommendations"], terms)
            )
            base_pct = round(base_hits / 20.0 * 100, 1)

            results = []
            for label, w in PRESETS:
                _apply_weights(w)
                hits = 0
                violations = 0
                for u, terms in personas:
                    recs = get_personalized_recommendations(db, u, query="", max_price=450, limit=5)["recommendations"]
                    if _has_hit3(recs, terms):
                        hits += 1
                    prof = db.query(UserProfile).filter(UserProfile.user_id == u.id).first()
                    for item in recs:
                        if prof.diet == "veg" and item["veg_type"] != "veg":
                            violations += 1
                        if prof.diet == "jain" and (item["veg_type"] != "veg" or not item.get("jain_friendly")):
                            violations += 1
                pct = round(hits / 20.0 * 100, 1)
                lift = round(pct - base_pct, 1)
                results.append((label, hits, pct, lift, violations))
                if trace_id:
                    record_score(trace_id, f"cal_hit3_{label.lower()}_pct", pct, "NUMERIC")

            # Test query-aware retrieval (breakfast vs dinner) on persona 0
            u0 = personas[0][0]
            save_memory_record(db, u0.id, {"text": "I love heavy biryani for dinner", "memory_type": "semantic", "scope": "dish", "polarity": "like", "source": "explicit", "confidence": 0.9, "dish_name": "biryani", "reason": "Likes biryani for dinner"}, sync_to_cognee=False)
            save_memory_record(db, u0.id, {"text": "I love light idli for breakfast", "memory_type": "semantic", "scope": "dish", "polarity": "like", "source": "explicit", "confidence": 0.9, "dish_name": "idli", "reason": "Likes idli for breakfast"}, sync_to_cognee=False)
            r_bfast = recall_user_memories(db, u0.id, "what should I eat for breakfast?")
            r_dinner = recall_user_memories(db, u0.id, "what should I eat for dinner?")
            bfast_first = r_bfast["bullets"][0].lower() if r_bfast["bullets"] else ""
            dinner_first = r_dinner["bullets"][0].lower() if r_dinner["bullets"] else ""
            query_aware_ok = ("breakfast" in bfast_first or "idli" in bfast_first) and ("dinner" in dinner_first or "biryani" in dinner_first)

            # Test LLM extraction fallback on nuanced episodic feedback
            llm_cands = extract_preference_candidates_with_llm(db, "Last time that spicy paneer curry gave me acidity and heartburn")
            llm_fallback_ok = len(llm_cands) >= 1 and any(c["polarity"] == "dislike" for c in llm_cands)

            # Test Cognee reserved-slot A/B on real user 'usr_25f87826ce4c4d8e' (read-only)
            slot_off = recall_user_memories(db, "usr_25f87826ce4c4d8e", "what should I eat for dinner?", reserve_cognee_slot=False)
            slot_on = recall_user_memories(db, "usr_25f87826ce4c4d8e", "what should I eat for dinner?", reserve_cognee_slot=True)

            if trace_id:
                record_score(trace_id, "cal_query_aware_ok", 1 if query_aware_ok else 0, "BOOLEAN")
                record_score(trace_id, "cal_llm_fallback_ok", 1 if llm_fallback_ok else 0, "BOOLEAN")
                root.update(output={"baseline_hit3_pct": base_pct, "presets": results, "query_aware_ok": query_aware_ok, "llm_fallback_ok": llm_fallback_ok})
        finally:
            _apply_weights(orig_weights)
            for u, _ in personas:
                forget_all_user_memories(db, u.id)
                db.delete(u)
            db.commit()
            db.close()
    flush_traces()

    print("\n=== 20-Persona Weight Calibration A/B Benchmark ===")
    print(f"Baseline Hit@3 (no memory): {base_pct:5.1f}% ({base_hits}/20 personas)")
    print("+--------------+-----------+-----------+-----------+------------+")
    print("| Preset       | Hit@3     | Hit@3 %   | Lift      | Violations |")
    print("+--------------+-----------+-----------+-----------+------------+")
    for label, hits, pct, lift, viol in results:
        print(f"| {label:<12} | {hits:>2}/20     | {pct:>6.1f}%   | {lift:>+5.1f} pp  | {viol:<10} |")
    print("+--------------+-----------+-----------+-----------+------------+")
    print(f"\nQuery-Aware Retrieval (breakfast vs dinner): {'PASS' if query_aware_ok else 'FAIL'}")
    print(f"  breakfast top memory: {bfast_first}")
    print(f"  dinner    top memory: {dinner_first}")
    print(f"\nLLM Fallback Extraction ('acidity & heartburn'): {'PASS' if llm_fallback_ok else 'FAIL'} ({len(llm_cands)} extracted)")
    for c in llm_cands:
        print(f"  -> [{c['memory_type']}/{c['scope']}/{c['polarity']}] {c['reason']}")
    print("\n=== Cognee Reserved-Slot A/B Test (reserve_cognee_slot) ===")
    print(f"  OFF (default): hits={slot_off['hits']} cognee_used={slot_off['cognee_used']} tokens={slot_off['injected_tokens']} ms={slot_off['recall_ms']} fallback={slot_off['fallback']}")
    print(f"  ON  (1 slot):  hits={slot_on['hits']} cognee_used={slot_on['cognee_used']} tokens={slot_on['injected_tokens']} ms={slot_on['recall_ms']} fallback={slot_on['fallback']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
