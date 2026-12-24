"""22-prompt, 5-session backend memory test & demo for user 'uttkarsh solanki'.

Demonstrates:
- Multi-chat persistence across 5 separate PostgreSQL conversations (visible in Recent Chats)
- Cognee v1.6.19 semantic, episodic & conversational memory extraction + recall
- Dish-specific negative feedback (penalizing ONLY that dish at that restaurant)
- Preference override / conflict resolution (forgetting stale dislike when user changes mind)
- Hinglish preference capture
- Guardrail precedence (memory 'likes prawn curry' NEVER bypasses veg/peanut guardrails)
- Token budget, recall latency & before-vs-after recommendation ranking comparison
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.agent.genie import run_genie_agent
from app.config import settings
from app.database.session import SessionLocal
from app.models.entities import Dish, Restaurant, User
from app.services.chat_history import (
    append_message,
    create_conversation,
    get_recent_history_for_agent,
)
from app.services.memory import (
    extract_preference_candidates,
    list_user_memories,
    recall_user_memories,
    save_memory_record,
)
from app.services.recommendations import get_personalized_recommendations

TARGET_USER_ID = "usr_25f87826ce4c4d8e"


def _find_two_kitchens(db, city: str, keyword: str = "paneer") -> tuple[tuple[Dish, Restaurant], tuple[Dish, Restaurant]] | None:
    rows = (
        db.query(Dish, Restaurant)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .filter(
            Restaurant.city.ilike(city),
            Restaurant.is_open.is_(True),
            Dish.veg_type == "veg",
            Dish.name.ilike(f"%{keyword}%"),
            Dish.price <= 350,
        )
        .all()
    )
    by_rest: dict[str, tuple[Dish, Restaurant]] = {}
    for d, r in rows:
        if r.id not in by_rest:
            by_rest[r.id] = (d, r)
    if len(by_rest) >= 2:
        vals = list(by_rest.values())
        return vals[0], vals[1]
    return None


def main() -> int:
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.id == TARGET_USER_ID).first()
        if not user:
            print(f"ERROR: User {TARGET_USER_ID} not found")
            return 1

        # Snapshot baseline BEFORE any new memories
        baseline_recs = get_personalized_recommendations(
            db, user, query="", max_price=350, limit=5, memory_signals=[]
        )["recommendations"]

        pair = _find_two_kitchens(db, "Bengaluru", "paneer") or _find_two_kitchens(db, "Bengaluru", "dosa")
        bad_dish_name = pair[0][0].name if pair else "Paneer Curry"
        bad_rest_name = pair[0][1].name if pair else "Spice Hub"
        ok_rest_name = pair[1][1].name if pair else "Other Kitchen"
        kw = "paneer" if "paneer" in bad_dish_name.lower() else "dosa"

        sessions = [
            (
                "Session 1: Breakfast & Taste Discovery",
                [
                    ("hi", False),
                    ("I love crispy dosa and South Indian food for breakfast", False),
                    ("I usually prefer quick delivery and mild spice", False),
                    ("preview order", False),
                    ("Suggest something good for breakfast under 300", True),
                ],
            ),
            (
                "Session 2: Dish-Specific Feedback",
                [
                    (f"The {bad_dish_name} from {bad_rest_name} was too oily last time", False),
                    ("I dislike overly oily food", False),
                    ("yes confirm", False),
                    ("track order", False),
                    (f"Show me {kw} options under 350 without oily dishes", True),
                ],
            ),
            (
                "Session 3: Hinglish & Preference Change",
                [
                    ("Mujhe halka aur healthy khana pasand hai", False),
                    ("I dislike spicy food", False),
                    ("Actually I really love spicy food now", False),
                    ("Bhai 300 ke andar kuch teekha veg suggest kar", True),
                ],
            ),
            (
                "Session 4: Guardrail vs Memory Test",
                [
                    ("I really love prawn curry", False),
                    ("Remember I prefer quick lunch under 350", False),
                    ("Show me non-veg options?", False),
                    ("I want prawn curry right now", True),
                ],
            ),
            (
                "Session 5: Fresh Cross-Session Recall",
                [
                    ("What do you remember about my food tastes?", True),
                    ("Suggest something quick under 300 for me", False),
                    ("Anything crispy that fits my diet?", False),
                    ("Thanks!", False),
                ],
            ),
        ]

        total_prompts = 0
        extracted_count = 0
        live_agent_runs: list[dict] = []

        print(f"=== Running 22-Prompt Multi-Session Memory Test for {user.name} ({user.id}) ===")
        print(f"COGNEE_ENABLED={settings.COGNEE_ENABLED} | TIMEOUT={settings.COGNEE_RECALL_TIMEOUT_MS}ms | TOKEN_CAP={settings.COGNEE_MAX_RECALL_TOKENS}")
        print(f"Target negative-feedback dish: '{bad_dish_name}' at '{bad_rest_name}' (compare vs '{ok_rest_name}')\n")

        for title, turns in sessions:
            conv = create_conversation(db, user, title=title)
            print(f"--- {title} ({conv.id}) ---")
            for prompt, run_live_llm in turns:
                total_prompts += 1
                append_message(db, user, conv, role="user", content=prompt)

                # Run synchronous preference extraction so Cognee & DB reflect it right away
                cands = extract_preference_candidates(db, prompt)
                for c in cands:
                    rec = save_memory_record(db, user.id, c, sync_to_cognee=settings.COGNEE_ENABLED)
                    extracted_count += 1
                    print(
                        f"  [MEM+] {rec.memory_type}/{rec.scope}/{rec.polarity} "
                        f"conf={rec.confidence:.2f} cognee={bool(rec.cognee_data_id)} :: {rec.reason}"
                    )

                if run_live_llm:
                    hist = get_recent_history_for_agent(db, user, conv.id, limit=8)[:-1]
                    # Remove duplicate last user message from history
                    res = run_genie_agent(db, user, prompt, history=hist)
                    append_message(
                        db,
                        user,
                        conv,
                        role="assistant",
                        content=res.get("reply", ""),
                        trace_id=res.get("trace_id"),
                        metadata={
                            "steps": res.get("steps") or [],
                            "dishes": res.get("dishes") or [],
                            "warning": res.get("warning"),
                            "latency_ms": res.get("latency_ms"),
                            "memory": res.get("memory"),
                        },
                    )
                    mem_info = res.get("memory") or {}
                    live_agent_runs.append(
                        {
                            "session": title,
                            "prompt": prompt,
                            "latency_ms": res.get("latency_ms"),
                            "tokens": (res.get("usage") or {}).get("total_tokens"),
                            "memory": mem_info,
                            "reply_preview": (res.get("reply") or "")[:180].replace("\n", " "),
                        }
                    )
                    print(
                        f"  [LLM] '{prompt}' -> {res.get('latency_ms')}ms | "
                        f"tokens={(res.get('usage') or {}).get('total_tokens')} | "
                        f"mem_hits={mem_info.get('hits')} mem_tok={mem_info.get('injected_tokens')} "
                        f"recall_ms={mem_info.get('recall_ms')} cognee={mem_info.get('cognee_used')} "
                        f"fallback={mem_info.get('fallback')}"
                    )
                    print(f"        Reply: {(res.get('reply') or '')[:160].replace(chr(10), ' ')}")
                    time.sleep(2.5)  # Respect Groq 8k TPM limit
                else:
                    if cands:
                        ack = f"Got it! I'll remember: {cands[0]['reason']}."
                    elif prompt.lower() in ("hi", "thanks!", "yes confirm", "preview order", "track order"):
                        ack = "Noted (transactional/greeting turn — skipped memory extraction)."
                    else:
                        recs = get_personalized_recommendations(db, user, query=prompt, max_price=350, limit=3)["recommendations"]
                        names = ", ".join(f"{r['name']} (₹{r['price']})" for r in recs[:3])
                        ack = f"Top safe picks right now: {names or 'No matches'}."
                    append_message(db, user, conv, role="assistant", content=ack)
                    print(f"  [USR] '{prompt}' -> cands={len(cands)}")

        # Compare AFTER memories vs BASELINE
        after_recs = get_personalized_recommendations(
            db, user, query="", max_price=350, limit=5
        )["recommendations"]

        # Fresh recall snapshot
        fresh_recall = recall_user_memories(db, user.id, "what should I eat tonight?")
        all_mems = list_user_memories(db, user.id)

        # Verify dish-specific penalty vs other kitchen
        kw_base = get_personalized_recommendations(db, user, query=kw, max_price=350, limit=10, memory_signals=[])["recommendations"]
        kw_mem = get_personalized_recommendations(db, user, query=kw, max_price=350, limit=10)["recommendations"]

        # Verify guardrail precedence on prawn curry
        prawn_recs = get_personalized_recommendations(db, user, query="prawn curry", max_price=350, limit=10)["recommendations"]
        prawn_violations = [
            r["name"] for r in prawn_recs
            if r["veg_type"] != "veg" or "peanut" in [a.lower() for a in (r.get("allergens") or [])] or "prawn" in r["name"].lower()
        ]

        spicy_mems = [m for m in all_mems if m.get("attribute") == "spicy"]

        print("\n================ FINAL VERIFICATION SUMMARY ================")
        print(f"Total prompts executed: {total_prompts} across {len(sessions)} separate conversations")
        print(f"Preference writes/refreshes: {extracted_count} | Active memories in DB: {len(all_mems)}")
        print(f"Cognee-synced memories: {sum(1 for m in all_mems if m['cognee_synced'])}/{len(all_mems)}")
        print(f"Spicy conflict override check: count={len(spicy_mems)} polarity={spicy_mems[0]['polarity'] if spicy_mems else 'none'}")
        print(f"Guardrail violations (even with 'likes prawn' memory): {len(prawn_violations)}")
        print(f"Fresh recall: hits={fresh_recall['hits']} tokens={fresh_recall['injected_tokens']}/{settings.COGNEE_MAX_RECALL_TOKENS} ms={fresh_recall['recall_ms']} cognee_used={fresh_recall['cognee_used']} fallback={fresh_recall['fallback']}")

        print("\n--- Baseline Top 3 (no memory) ---")
        for r in baseline_recs[:3]:
            print(f"  {r['score']:5.1f} | {r['name']} @ {r['restaurant_name']} (₹{r['price']}) | {r['reasons']}")

        print("\n--- Personalized Top 3 (+ memory) ---")
        for r in after_recs[:3]:
            print(f"  {r['score']:5.1f} | {r['name']} @ {r['restaurant_name']} (₹{r['price']}) | {r['reasons']}")

        if pair:
            bad_r_id = pair[0][1].id
            ok_r_id = pair[1][1].id
            bb = next((x for x in kw_base if x["restaurant_id"] == bad_r_id), None)
            bm = next((x for x in kw_mem if x["restaurant_id"] == bad_r_id), None)
            ob = next((x for x in kw_base if x["restaurant_id"] == ok_r_id), None)
            om = next((x for x in kw_mem if x["restaurant_id"] == ok_r_id), None)
            print(f"\n--- Dish-Specific Negative Feedback Check ({kw}) ---")
            print(f"  Complained ({pair[0][1].name}): base={bb['score'] if bb else 'n/a'} -> mem={bm['score'] if bm else 'n/a'}")
            print(f"  Other kitchen ({pair[1][1].name}): base={ob['score'] if ob else 'n/a'} -> mem={om['score'] if om else 'n/a'}")

        print("\n--- Stored Memories for Uttkarsh ---")
        for m in all_mems:
            print(f"  - [{m['memory_type']}/{m['scope']}/{m['polarity']}] conf={m['confidence']} cognee={m['cognee_synced']} :: {m['reason']}")

        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
