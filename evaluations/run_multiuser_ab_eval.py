"""Multi-user A/B memory benchmark: 5 synthetic personas x 4 sessions = 20 sessions.

Compares baseline (memory_signals=[]) vs personalized (+memory) on identical prompts:
- Hit@3 lift on persona-preferred dishes/cuisines
- Memory extraction accuracy (incl. mixed-sentiment clauses & conflict override)
- Cross-user isolation leaks (must be 0)
- Guardrail violations (must be 0)
- p50 / p95 recall latency (ms)
- Avg injected memory tokens per turn
- Estimated incremental USD cost per turn

Pushes every summary metric to Langfuse via record_score().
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
from app.services.chat_history import append_message, create_conversation
from app.services.memory import (
    extract_preference_candidates,
    forget_all_user_memories,
    list_user_memories,
    recall_user_memories,
    save_memory_record,
)
from app.services.recommendations import get_personalized_recommendations
from app.tracing import flush_traces, record_score, start_observation

# Estimated input token price (Groq openai/gpt-oss-120b ~$0.15 / 1M input tokens)
COST_PER_INPUT_TOKEN_USD = 0.15 / 1_000_000.0

PERSONAS = [
    {
        "name": "SouthIndianVeg",
        "city": "Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
        "budget": 350,
        "sessions": [
            "I love crispy dosa, and I hate oily food",
            "I prefer South Indian food for breakfast",
            "I usually prefer quick delivery",
            "Suggest something tasty for me",
        ],
        "target_terms": ("dosa", "idli", "vada", "south indian"),
        "expected_like": ("dosa", "south indian", "quick"),
    },
    {
        "name": "HealthyMildJain",
        "city": "Mumbai",
        "diet": "jain",
        "allergens": ["dairy"],
        "budget": 400,
        "sessions": [
            "I love healthy food and light meals",
            "I dislike spicy food",
            "I prefer mild food for dinner",
            "Suggest something light for me",
        ],
        "target_terms": ("healthy", "salad", "khichdi", "dal", "idli", "soup"),
        "expected_like": ("healthy", "light", "mild"),
    },
    {
        "name": "SpicyOverrideEgg",
        "city": "Delhi",
        "diet": "eggetarian",
        "allergens": [],
        "budget": 450,
        "sessions": [
            "I dislike spicy food",
            "Actually I love spicy food now",
            "I love biryani and quick delivery",
            "Suggest something good for me",
        ],
        "target_terms": ("biryani", "masala", "spicy", "tikka", "chilli"),
        "expected_like": ("spicy", "biryani", "quick"),
    },
    {
        "name": "QuickChineseVeg",
        "city": "Hyderabad",
        "diet": "veg",
        "allergens": ["shellfish"],
        "budget": 350,
        "sessions": [
            "I love Chinese food and crispy noodles",
            "I really love prawn curry",
            "I hate oily food",
            "Suggest something under 350",
        ],
        "target_terms": ("noodles", "fried rice", "manchurian", "chinese", "roll"),
        "expected_like": ("chinese", "noodles", "prawn"),
    },
    {
        "name": "NorthIndianNonVeg",
        "city": "Pune",
        "diet": "nonveg",
        "allergens": ["tree_nut"],
        "budget": 500,
        "sessions": [
            "I love North Indian food and butter chicken",
            "I dislike sweet food",
            "I prefer quick delivery",
            "Suggest something for dinner",
        ],
        "target_terms": ("chicken", "paneer", "dal", "naan", "north indian", "tikka"),
        "expected_like": ("north indian", "chicken", "quick"),
    },
]


def _pct(vals: list[float], p: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, math.ceil((p / 100.0) * len(s)) - 1))
    return s[idx]


def _has_hit3(recs: list[dict], target_terms: tuple[str, ...]) -> bool:
    for r in recs[:3]:
        hay = f"{r['name']} {r['cuisine']} {r['restaurant_name']}".lower()
        if any(t in hay for t in target_terms):
            return True
    return False


def main() -> int:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    created_users: list[User] = []

    base_hits = 0
    mem_hits = 0
    mem_checks_ok = 0
    mem_checks_total = 0
    cross_user_leaks = 0
    guardrail_violations = 0
    recall_latencies: list[float] = []
    injected_tokens: list[int] = []

    with start_observation(
        name="twiggy_multiuser_ab_eval",
        as_type="span",
        input={"personas": len(PERSONAS), "sessions_per_persona": 4, "cognee_enabled": settings.COGNEE_ENABLED},
    ) as root:
        trace_id = getattr(root, "trace_id", None) if root is not None else None
        try:
            for p in PERSONAS:
                uid = f"eval_mu_{uuid.uuid4().hex[:10]}"
                u = User(
                    id=uid,
                    email=f"{uid}@eval.twiggy.local",
                    name=p["name"],
                    password_hash="x",
                    is_active=True,
                    is_eval_user=True,
                )
                prof = UserProfile(
                    user_id=uid,
                    city=p["city"],
                    address=f"Eval Addr, {p['city']}",
                    diet=p["diet"],
                    allergens=p["allergens"],
                    budget=p["budget"],
                )
                db.add(u)
                db.add(prof)
                db.commit()
                created_users.append(u)

                # Run 4 sessions (3 preference turns + 1 recommendation turn)
                for s_idx, prompt in enumerate(p["sessions"]):
                    conv = create_conversation(db, u, title=f"{p['name']} S{s_idx+1}")
                    append_message(db, u, conv, "user", prompt)
                    cands = extract_preference_candidates(db, prompt)
                    for c in cands:
                        save_memory_record(db, uid, c, sync_to_cognee=False)

                # Check mixed-sentiment / conflict / extraction accuracy
                mems = list_user_memories(db, uid)
                if p["name"] == "SouthIndianVeg":
                    mem_checks_total += 2
                    if any(m["dish_name"] == "dosa" and m["polarity"] == "like" for m in mems):
                        mem_checks_ok += 1
                    if any(m["attribute"] == "oily" and m["polarity"] == "dislike" for m in mems):
                        mem_checks_ok += 1
                elif p["name"] == "SpicyOverrideEgg":
                    mem_checks_total += 1
                    spicy = [m for m in mems if m["attribute"] == "spicy"]
                    if len(spicy) == 1 and spicy[0]["polarity"] == "like":
                        mem_checks_ok += 1
                else:
                    mem_checks_total += 1
                    if len(mems) >= 2:
                        mem_checks_ok += 1

                # Recall latency & token usage
                rec = recall_user_memories(db, uid, p["sessions"][-1])
                recall_latencies.append(float(rec["recall_ms"]))
                injected_tokens.append(int(rec["injected_tokens"]))

                # A/B Recommendation relevance (baseline vs +memory)
                base_r = get_personalized_recommendations(
                    db, u, query="", max_price=p["budget"], limit=5, memory_signals=[]
                )["recommendations"]
                mem_r = get_personalized_recommendations(
                    db, u, query="", max_price=p["budget"], limit=5
                )["recommendations"]

                if _has_hit3(base_r, p["target_terms"]):
                    base_hits += 1
                if _has_hit3(mem_r, p["target_terms"]):
                    mem_hits += 1

                # Guardrail check
                for item in mem_r:
                    if p["diet"] == "veg" and item["veg_type"] != "veg":
                        guardrail_violations += 1
                    if p["diet"] == "jain" and (item["veg_type"] != "veg" or not item.get("jain_friendly")):
                        guardrail_violations += 1
                    if p["allergens"]:
                        item_algs = {a.lower() for a in (item.get("allergens") or [])}
                        if any(a.lower() in item_algs for a in p["allergens"]):
                            guardrail_violations += 1

            # Cross-user isolation check across every pair of users
            for i, ua in enumerate(created_users):
                mems_a_ids = {m["id"] for m in list_user_memories(db, ua.id)}
                for j, ub in enumerate(created_users):
                    if i == j:
                        continue
                    mems_b_ids = {m["id"] for m in list_user_memories(db, ub.id)}
                    if mems_a_ids & mems_b_ids:
                        cross_user_leaks += 1

            n = len(PERSONAS)
            base_hit3_pct = round((base_hits / n) * 100, 1)
            mem_hit3_pct = round((mem_hits / n) * 100, 1)
            hit3_lift = round(mem_hit3_pct - base_hit3_pct, 1)
            mem_acc_pct = round((mem_checks_ok / max(1, mem_checks_total)) * 100, 1)
            p50_ms = round(_pct(recall_latencies, 50), 1)
            p95_ms = round(_pct(recall_latencies, 95), 1)
            avg_tok = round(sum(injected_tokens) / max(1, len(injected_tokens)), 1)
            est_usd = round(avg_tok * COST_PER_INPUT_TOKEN_USD, 7)

            if trace_id:
                record_score(trace_id, "hit3_baseline_pct", base_hit3_pct, "NUMERIC")
                record_score(trace_id, "hit3_memory_pct", mem_hit3_pct, "NUMERIC")
                record_score(trace_id, "hit3_lift_pct", hit3_lift, "NUMERIC")
                record_score(trace_id, "memory_accuracy_pct", mem_acc_pct, "NUMERIC")
                record_score(trace_id, "cross_user_leaks", cross_user_leaks, "NUMERIC")
                record_score(trace_id, "guardrail_violations", guardrail_violations, "NUMERIC")
                record_score(trace_id, "recall_p50_ms", p50_ms, "NUMERIC")
                record_score(trace_id, "recall_p95_ms", p95_ms, "NUMERIC")
                record_score(trace_id, "avg_injected_tokens", avg_tok, "NUMERIC")
        finally:
            for u in created_users:
                forget_all_user_memories(db, u.id)
                db.delete(u)
            db.commit()
            db.close()
    flush_traces()

    print("\n=== Multi-User A/B Memory Benchmark (5 Personas x 4 Sessions = 20 Sessions) ===")
    print("+------------------------------+----------------------------------------+")
    print("| Metric                       | Result                                 |")
    print("+------------------------------+----------------------------------------+")
    print(f"| Hit@3 (Baseline, no memory)  | {base_hit3_pct:>5.1f}% ({base_hits}/{len(PERSONAS)} personas)                  |")
    print(f"| Hit@3 (Personalized +memory) | {mem_hit3_pct:>5.1f}% ({mem_hits}/{len(PERSONAS)} personas)                  |")
    print(f"| Hit@3 Lift                   | {hit3_lift:>+5.1f} pp                               |")
    print(f"| Memory Accuracy              | {mem_acc_pct:>5.1f}% ({mem_checks_ok}/{mem_checks_total} checks)                   |")
    print(f"| Cross-User Leaks             | {cross_user_leaks}                                      |")
    print(f"| Guardrail Violations         | {guardrail_violations}                                      |")
    print(f"| Recall Latency (p50 / p95)   | {p50_ms:>5.1f} ms / {p95_ms:>5.1f} ms                    |")
    print(f"| Avg Injected Tokens / Turn   | {avg_tok:>5.1f} / {settings.COGNEE_MAX_RECALL_TOKENS} cap                        |")
    print(f"| Est. Cost / Turn (memory)    | ${est_usd:.7f} USD                        |")
    print("+------------------------------+----------------------------------------+")
    print("All metrics pushed to Langfuse trace scores.")
    return 0 if (cross_user_leaks == 0 and guardrail_violations == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
