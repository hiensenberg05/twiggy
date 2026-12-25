"""Fifth memory layer: Cognee semantic, episodic & conversational memory adapter.

Design principles:
- Strictly secondary to UserProfile and hard deterministic guardrails (diet, allergens, budget).
- Strict per-user isolation: dataset name is ALWAYS `twiggy_user_{user.id}` from verified auth.
- Zero duplication of PostgreSQL order history (`orders` stays the sole source of +22/+12 boosts).
- Structured metadata index in Neon PostgreSQL (`user_memories`) provides fast (~5ms)
  dish-specific feedback, explicit/inferred confidence, timestamps, recency decay,
  deduplication, and instant forget() listing.
- Cognee v1.0 (`remember`, `recall`, `improve`, `forget`) provides semantic, episodic,
  and conversational graph+vector memory when `COGNEE_ENABLED=true`.
- Graceful fallback: if Cognee is disabled, slow (> COGNEE_RECALL_TIMEOUT_MS), or raises,
  everything continues seamlessly with zero errors.
"""

import asyncio
from datetime import datetime, timezone
import logging
import os
from pathlib import Path
import re
import threading
import time
from typing import Any
import uuid

from sqlalchemy.orm import Session

from app.config import settings
from app.database.session import SessionLocal
from app.models.entities import Restaurant, UserMemoryRecord, utcnow
from app.tracing import start_observation

logger = logging.getLogger("twiggy.memory")

_cognee_lock = threading.Lock()
_cognee_configured = False
_cognee_unavailable_reason: str | None = None

KNOWN_CUISINES = [
    "north indian",
    "south indian",
    "biryani",
    "chinese",
    "desserts",
    "healthy",
    "seafood",
    "street food",
]

KNOWN_ATTRIBUTES: dict[str, tuple[str, str]] = {
    # keyword -> (canonical_attribute, human_label)
    "oily": ("oily", "less oily / light food"),
    "greasy": ("oily", "less oily / light food"),
    "crispy": ("crispy", "crispy dishes"),
    "crunchy": ("crispy", "crispy dishes"),
    "spicy": ("spicy", "spicy food"),
    "teekha": ("spicy", "spicy food"),
    "tikha": ("spicy", "spicy food"),
    "fiery": ("spicy", "spicy food"),
    "mild": ("mild", "mild / subtle spice"),
    "light": ("light", "light meals"),
    "halka": ("light", "light meals"),
    "sweet": ("sweet", "sweet flavors"),
    "meetha": ("sweet", "sweet flavors"),
    "heavy": ("heavy", "heavy / rich meals"),
    "rich": ("heavy", "heavy / rich meals"),
    "quick": ("quick", "quick delivery"),
    "fast": ("quick", "quick delivery"),
    "jaldi": ("quick", "quick delivery"),
    "healthy": ("healthy", "healthy food"),
    "fresh": ("fresh", "fresh dishes"),
}

TRANSACTIONAL_SKIP_PATTERNS = re.compile(
    r"^\s*(?:hi|hello|hey|ok|okay|yes|yeah|yep|confirm|no|nope|cancel|thanks|thank you|"
    r"preview(?:\s+order)?|place\s+(?:the\s+)?order|view\s+cart|track\s+order|checkout)\s*[.!?]*\s*$",
    re.IGNORECASE,
)

PREFERENCE_TRIGGER_RE = re.compile(
    r"\b("
    r"i\s+(?:really\s+)?(?:prefer|love|like|enjoy|hate|dislike|avoid|want\s+less|can'?t\s+stand)|"
    r"too\s+(?:oily|spicy|sweet|salty|heavy|bland|greasy|cold|dry)|"
    r"not\s+(?:too\s+)?(?:oily|spicy|sweet|heavy|greasy)|"
    r"less\s+(?:oily|spicy|sweet|salt|heavy)|"
    r"usually\s+(?:prefer|like|eat|order|want)|"
    r"always\s+(?:prefer|like|want|avoid)|"
    r"never\s+(?:like|order|want)|"
    r"was\s+(?:amazing|great|delicious|awesome|bad|awful|terrible|oily|bland|too\s+\w+)|"
    r"didn'?t\s+like|don'?t\s+like|do\s+not\s+like|"
    r"mujhe\s+.{1,40}\s*(?:pasand|nahi\s+pasand|chahiye|accha\s+lagta)|"
    r"bahut\s+(?:teekha|oil|oily|meetha|heavy)|"
    r"kam\s+(?:teekha|oil|oily|meetha)"
    r")\b",
    re.IGNORECASE,
)

NEGATIVE_RE = re.compile(
    r"\b(hate|dislike|avoid|didn'?t\s+like|don'?t\s+like|do\s+not\s+like|"
    r"too\s+(?:oily|spicy|sweet|salty|heavy|bland|greasy|cold|dry)|"
    r"not\s+(?:too\s+)?(?:oily|spicy|sweet|heavy|greasy)|"
    r"less\s+(?:oily|spicy|sweet|heavy)|"
    r"can'?t\s+stand|never\s+(?:like|order|want)|bad|awful|terrible|"
    r"nahi\s+pasand|bahut\s+(?:teekha|oil|oily|meetha|heavy)|kam\s+(?:teekha|oil|oily|meetha))\b",
    re.IGNORECASE,
)

DISH_WORDS = [
    "biryani", "dosa", "paneer", "idli", "vada", "paratha", "roti", "naan",
    "noodles", "fried rice", "manchurian", "momos", "chole", "bhature", "dal",
    "tikka", "roll", "chaat", "pani puri", "samosa", "brownie", "rasmalai",
    "gulab jamun", "prawn", "fish", "chicken", "mutton", "egg", "curry",
    "khichdi", "pulao", "salad", "bowl", "soup",
    "pasta", "pizza", "burger", "uttapam", "upma", "poha", "korma", "butter chicken",
]


def user_dataset_name(user_id: str) -> str:
    """Strictly derive Cognee dataset namespace from verified auth user ID."""
    safe = re.sub(r"[^a-zA-Z0-9_]", "_", user_id)
    return f"twiggy_user_{safe}"


def _configure_cognee() -> bool:
    """Lazily configure Cognee v1.0 for Groq LLM + local Fastembed (zero OpenAI key)."""
    global _cognee_configured, _cognee_unavailable_reason
    if not settings.COGNEE_ENABLED:
        return False
    if _cognee_configured:
        return True
    if _cognee_unavailable_reason:
        return False

    with _cognee_lock:
        if _cognee_configured:
            return True
        if not settings.GROQ_API_KEY:
            _cognee_unavailable_reason = "GROQ_API_KEY missing"
            return False
        try:
            # Configure env BEFORE importing cognee so both LLM and embedding match
            os.environ["LLM_PROVIDER"] = settings.COGNEE_LLM_PROVIDER
            os.environ["LLM_MODEL"] = settings.COGNEE_LLM_MODEL
            os.environ["LLM_API_KEY"] = settings.GROQ_API_KEY
            os.environ["EMBEDDING_PROVIDER"] = settings.COGNEE_EMBEDDING_PROVIDER
            os.environ["EMBEDDING_MODEL"] = settings.COGNEE_EMBEDDING_MODEL
            os.environ["EMBEDDING_DIMENSIONS"] = str(settings.COGNEE_EMBEDDING_DIMENSIONS)
            os.environ.setdefault("ENABLE_BACKEND_ACCESS_CONTROL", "false")
            os.environ.setdefault("CACHING", "false")
            os.environ.setdefault("TELEMETRY_DISABLED", "1")

            if settings.COGNEE_STORAGE_DIR:
                storage = Path(settings.COGNEE_STORAGE_DIR)
            else:
                storage = Path(__file__).resolve().parents[2] / ".cognee_data"
            storage.mkdir(parents=True, exist_ok=True)
            os.environ.setdefault("SYSTEM_ROOT_DIRECTORY", str(storage / "system"))
            os.environ.setdefault("DATA_ROOT_DIRECTORY", str(storage / "data"))

            import cognee  # noqa: F401

            _cognee_configured = True
            logger.info(
                "Cognee configured: model=%s embed=%s dir=%s",
                settings.COGNEE_LLM_MODEL,
                settings.COGNEE_EMBEDDING_MODEL,
                storage,
            )
            return True
        except Exception as exc:
            _cognee_unavailable_reason = str(exc)
            logger.warning("Cognee unavailable, falling back gracefully: %s", exc)
            return False


def _run_async(coro: Any, timeout_s: float) -> Any:
    """Run an async Cognee call with a strict timeout from sync/worker threads."""
    async def _bounded():
        return await asyncio.wait_for(coro, timeout=timeout_s)

    return asyncio.run(_bounded())


def _approx_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def _recency_decay(last_confirmed: datetime | None) -> float:
    if not last_confirmed:
        return 1.0
    now = datetime.now(timezone.utc)
    if last_confirmed.tzinfo is None:
        last_confirmed = last_confirmed.replace(tzinfo=timezone.utc)
    age_days = max(0.0, (now - last_confirmed).total_seconds() / 86400.0)
    half_life = max(1.0, float(settings.MEMORY_RECENCY_HALF_LIFE_DAYS))
    return 0.5 ** (age_days / half_life)


def _norm_key(scope: str, dish: str | None, rest_id: str | None, rest_name: str | None, cuisine: str | None, attr: str | None) -> str:
    parts = [
        scope.lower(),
        (dish or "").strip().lower(),
        (rest_id or rest_name or "").strip().lower(),
        (cuisine or "").strip().lower(),
        (attr or "").strip().lower(),
    ]
    return "|".join(parts)[:195]


def _match_restaurant_in_text(db: Session, text_low: str) -> tuple[str | None, str | None]:
    """Match a specific restaurant name if mentioned (enables dish+restaurant negative feedback)."""
    from_match = re.search(
        r"\b(?:from|at|of)\s+([a-z0-9][a-z0-9\s'&-]{2,36}?)(?:\s+(?:was|is|were|had|too|very|really|didn'?t|don'?t)|[,.!?]|$)",
        text_low,
    )
    if not from_match:
        return None, None
    candidate = from_match.group(1).strip()
    if len(candidate) < 3 or candidate in ("the", "this", "that", "here", "there"):
        return None, None
    row = (
        db.query(Restaurant.id, Restaurant.name)
        .filter(Restaurant.name.ilike(f"%{candidate}%"))
        .first()
    )
    if row:
        return row[0], row[1]
    return None, candidate.title()


def _extract_from_clause(db: Session, clause: str) -> list[dict[str, Any]]:
    text = (clause or "").strip()
    if len(text) < 5 or TRANSACTIONAL_SKIP_PATTERNS.match(text):
        return []
    if not PREFERENCE_TRIGGER_RE.search(text):
        return []

    t_low = text.lower()
    is_negative = bool(NEGATIVE_RE.search(t_low))
    polarity = "dislike" if is_negative else "like"

    rest_id, rest_name = _match_restaurant_in_text(db, t_low)
    matched_dish = next((d for d in DISH_WORDS if re.search(rf"\b{re.escape(d)}\b", t_low)), None)
    matched_cuisine = next((c for c in KNOWN_CUISINES if c in t_low), None)

    matched_attr: tuple[str, str] | None = None
    for kw, pair in KNOWN_ATTRIBUTES.items():
        if re.search(rf"\b{re.escape(kw)}\b", t_low):
            matched_attr = pair
            break

    candidates: list[dict[str, Any]] = []

    if matched_dish:
        reason_bits = []
        if matched_attr:
            reason_bits.append(f"too {matched_attr[0]}" if is_negative and matched_attr[0] in ("oily", "spicy", "sweet", "heavy") else matched_attr[0])
        if rest_name:
            reason = f"{'Negative' if is_negative else 'Positive'} feedback on {matched_dish} at {rest_name}"
            if reason_bits:
                reason += f" ({', '.join(reason_bits)})"
            candidates.append(
                {
                    "text": text[:300],
                    "memory_type": "episodic",
                    "scope": "dish",
                    "polarity": polarity,
                    "source": "explicit",
                    "confidence": 0.92,
                    "dish_name": matched_dish,
                    "restaurant_id": rest_id,
                    "restaurant_name": rest_name,
                    "cuisine": matched_cuisine,
                    "attribute": matched_attr[0] if matched_attr else None,
                    "reason": reason,
                }
            )
        else:
            reason = f"{'Dislikes' if is_negative else 'Likes'} {matched_dish}"
            if reason_bits:
                reason += f" ({', '.join(reason_bits)})"
            candidates.append(
                {
                    "text": text[:300],
                    "memory_type": "semantic",
                    "scope": "dish",
                    "polarity": polarity,
                    "source": "explicit",
                    "confidence": 0.88,
                    "dish_name": matched_dish,
                    "restaurant_id": None,
                    "restaurant_name": None,
                    "cuisine": matched_cuisine,
                    "attribute": matched_attr[0] if matched_attr else None,
                    "reason": reason,
                }
            )
    elif matched_cuisine:
        candidates.append(
            {
                "text": text[:300],
                "memory_type": "semantic",
                "scope": "cuisine",
                "polarity": polarity,
                "source": "explicit",
                "confidence": 0.9,
                "dish_name": None,
                "restaurant_id": rest_id,
                "restaurant_name": rest_name,
                "cuisine": matched_cuisine.title(),
                "attribute": matched_attr[0] if matched_attr else None,
                "reason": f"{'Dislikes' if is_negative else 'Prefers'} {matched_cuisine.title()} cuisine",
            }
        )
    elif matched_attr:
        attr_key, _attr_label = matched_attr
        candidates.append(
            {
                "text": text[:300],
                "memory_type": "conversational",
                "scope": "attribute",
                "polarity": polarity,
                "source": "explicit",
                "confidence": 0.86,
                "dish_name": None,
                "restaurant_id": None,
                "restaurant_name": None,
                "cuisine": None,
                "attribute": attr_key,
                "reason": f"{'Avoids' if is_negative else 'Prefers'} {attr_key} food",
            }
        )
    elif rest_id or rest_name:
        candidates.append(
            {
                "text": text[:300],
                "memory_type": "episodic",
                "scope": "restaurant",
                "polarity": polarity,
                "source": "explicit",
                "confidence": 0.88,
                "dish_name": None,
                "restaurant_id": rest_id,
                "restaurant_name": rest_name,
                "cuisine": None,
                "attribute": None,
                "reason": f"{'Disliked' if is_negative else 'Liked'} {rest_name}",
            }
        )

    return candidates


def extract_preference_candidates(db: Session, user_message: str) -> list[dict[str, Any]]:
    """Cheap heuristic gate extracting structured preferences before touching any LLM.

    Splits compound sentences on ',', ';', 'but', 'and', 'lekin' so mixed sentiment
    like 'I love crispy dosa, and I hate oily food' preserves each clause's polarity.
    """
    text = (user_message or "").strip()
    if len(text) < 8 or TRANSACTIONAL_SKIP_PATTERNS.match(text):
        return []

    clauses = [
        c.strip()
        for c in re.split(r"[,;]+|\b(?:but|and|however|lekin|par)\b", text, flags=re.IGNORECASE)
        if c.strip()
    ]
    if len(clauses) <= 1:
        return _extract_from_clause(db, text)

    results: list[dict[str, Any]] = []
    for cl in clauses:
        results.extend(_extract_from_clause(db, cl))
    if not results:
        return _extract_from_clause(db, text)
    return results


# Soft cues that bypass regex but warrant a cheap background openai/gpt-oss-20b extraction
_LLM_FALLBACK_CUE_RE = re.compile(
    r"\b("
    r"acidity|heartburn|bloated|indigestion|stomach|upset|nausea|allergic|reaction|"
    r"headache|sick|ill|unwell|digest|heavy|greasy|stale|cold|undercooked|overcooked|"
    r"burnt|raw|soggy|dry|rubbery|salty|bland|sour|bitter|favorite|favourite|craving|"
    r"hooked|obsessed|comfort\s+food|last\s+time|never\s+again|didn'?t\s+sit|"
    r"pet|kharab|bimar|thanda|jala|kaccha|zyada\s+namak|mood"
    r")\b",
    re.IGNORECASE,
)


def extract_preference_candidates_with_llm(db: Session, user_message: str) -> list[dict[str, Any]]:
    """Cheap background Groq openai/gpt-oss-20b fallback for nuanced episodic feedback.

    Only invoked when regex heuristic returns [] AND message contains a soft feedback cue.
    """
    if not settings.COGNEE_LLM_EXTRACT_FALLBACK or not settings.GROQ_API_KEY:
        return []
    text = (user_message or "").strip()
    if len(text) < 12 or TRANSACTIONAL_SKIP_PATTERNS.match(text):
        return []
    if not _LLM_FALLBACK_CUE_RE.search(text):
        return []

    try:
        import json as _json
        from groq import Groq

        client = Groq(api_key=settings.GROQ_API_KEY, timeout=10.0, max_retries=0)
        prompt = (
            "Extract reusable food preferences or negative episodic feedback from this message.\n"
            "Return ONLY a JSON object: {\"items\": [{\"memory_type\": \"episodic|semantic|conversational\", "
            "\"scope\": \"dish|restaurant|cuisine|attribute\", \"polarity\": \"like|dislike\", "
            "\"dish_name\": str|null, \"restaurant_name\": str|null, \"cuisine\": str|null, "
            "\"attribute\": str|null, \"reason\": str}]}.\n"
            "If nothing reusable is present, return {\"items\": []}.\n"
            f"Message: {text[:300]}"
        )
        resp = client.chat.completions.create(
            model=settings.GROQ_FALLBACK_MODEL or "openai/gpt-oss-20b",
            messages=[{"role": "user", "content": prompt}],
            temperature=0.0,
            max_tokens=450,
        )
        raw = (resp.choices[0].message.content or "").strip()
        m = re.search(r"\{.*\}", raw, re.DOTALL)
        if not m:
            return []
        parsed = _json.loads(m.group(0))
        out: list[dict[str, Any]] = []
        for item in (parsed.get("items") or [])[:3]:
            pol = "dislike" if str(item.get("polarity")).lower() == "dislike" else "like"
            scope = str(item.get("scope") or "attribute").lower()
            if scope not in ("dish", "restaurant", "cuisine", "attribute"):
                scope = "attribute"
            mtype = str(item.get("memory_type") or "episodic").lower()
            if mtype not in ("semantic", "episodic", "conversational"):
                mtype = "episodic"
            rest_name = item.get("restaurant_name")
            rest_id = None
            if rest_name:
                row = (
                    db.query(Restaurant.id, Restaurant.name)
                    .filter(Restaurant.name.ilike(f"%{str(rest_name).strip()}%"))
                    .first()
                )
                if row:
                    rest_id, rest_name = row[0], row[1]
            out.append(
                {
                    "text": text[:300],
                    "memory_type": mtype,
                    "scope": scope,
                    "polarity": pol,
                    "source": "inferred",
                    "confidence": 0.78,
                    "dish_name": (str(item["dish_name"]).lower() if item.get("dish_name") else None),
                    "restaurant_id": rest_id,
                    "restaurant_name": str(rest_name) if rest_name else None,
                    "cuisine": (str(item["cuisine"]).title() if item.get("cuisine") else None),
                    "attribute": (str(item["attribute"]).lower() if item.get("attribute") else None),
                    "reason": str(item.get("reason") or text[:120])[:220],
                }
            )
        return out
    except Exception as exc:
        logger.warning("LLM memory extraction fallback skipped: %s", exc)
        return []


def _query_relevance_boost(record: UserMemoryRecord, query: str) -> float:
    """Zero-LLM query-aware boost so breakfast memories don't crowd out dinner queries."""
    q_low = (query or "").strip().lower()
    if not q_low:
        return 0.0
    stop = {
        "the", "and", "for", "with", "under", "below", "want", "show", "give", "order",
        "something", "what", "should", "eat", "food", "meal", "me", "my", "please", "can",
    }
    q_tokens = {w for w in re.split(r"[^a-z0-9]+", q_low) if len(w) >= 3 and w not in stop}
    if not q_tokens:
        return 0.0
    hay = " ".join(
        filter(
            None,
            [
                record.dish_name,
                record.restaurant_name,
                record.cuisine,
                record.attribute,
                record.reason,
                record.text,
            ],
        )
    ).lower()
    hits = sum(1 for tok in q_tokens if tok in hay)
    boost = min(1.5, hits * 0.6)
    # Meal-period alignment (breakfast / lunch / evening / dinner)
    for mp in ("breakfast", "lunch", "evening", "dinner"):
        if mp in q_low:
            if mp in hay:
                boost += 1.0
            elif any(other in hay for other in ("breakfast", "lunch", "evening", "dinner") if other != mp):
                boost -= 0.4
    return boost


def _cognee_remember_sync(user_id: str, text: str) -> str | None:
    if not _configure_cognee():
        return None
    try:
        import cognee

        ds = user_dataset_name(user_id)
        # self_improvement=False keeps improve() off the hot path to protect Groq 8k TPM
        res = _run_async(
            cognee.remember(
                text,
                dataset_name=ds,
                self_improvement=False,
                run_in_background=False,
                raise_on_error=False,
            ),
            timeout_s=20.0,
        )
        if res is None:
            return None
        # Cognee 1.6 RememberResult may expose data_id, dataset_id, or items list
        if isinstance(res, dict):
            return str(res.get("data_id") or res.get("dataset_id") or res.get("status") or "synced")
        for attr in ("data_id", "dataset_id", "pipeline_run_id", "status"):
            val = getattr(res, attr, None)
            if val:
                return str(val)
        return "synced"
    except Exception as exc:
        logger.warning("Cognee remember fallback (user=%s): %s", user_id, exc)
        return None


def _cognee_forget_sync(user_id: str, data_id: str | None = None, all_for_user: bool = False) -> bool:
    if not _configure_cognee():
        return False
    try:
        import cognee

        ds = user_dataset_name(user_id)
        if all_for_user:
            _run_async(cognee.forget(dataset=ds), timeout_s=10.0)
            return True
        if data_id and data_id != "synced":
            try:
                _run_async(cognee.forget(data_id=uuid.UUID(data_id), dataset=ds), timeout_s=10.0)
                return True
            except ValueError:
                return False
        return False
    except Exception as exc:
        logger.warning("Cognee forget fallback (user=%s): %s", user_id, exc)
        return False


def _cognee_recall_sync(user_id: str, query_text: str, top_k: int) -> tuple[list[str], bool]:
    """Returns (snippets, fallback_occurred)."""
    if not _configure_cognee():
        return [], False
    try:
        import cognee

        ds = user_dataset_name(user_id)
        timeout_s = max(0.1, float(settings.COGNEE_RECALL_TIMEOUT_MS) / 1000.0)
        res = _run_async(
            cognee.recall(query_text=query_text, datasets=[ds], top_k=top_k),
            timeout_s=timeout_s,
        )
        snippets: list[str] = []
        for item in res or []:
            txt = ""
            if isinstance(item, str):
                txt = item
            elif isinstance(item, dict):
                txt = str(item.get("text") or item.get("search_result") or item.get("content") or "")
            else:
                txt = str(getattr(item, "text", None) or getattr(item, "search_result", None) or item)
            txt = " ".join(txt.strip().split())
            if txt:
                snippets.append(txt[:160])
        return snippets, False
    except Exception as exc:
        logger.warning("Cognee recall fallback (user=%s): %s", user_id, exc)
        return [], True


def _cognee_improve_sync(user_id: str) -> dict[str, Any]:
    if not _configure_cognee():
        return {"ok": False, "reason": "cognee_disabled_or_unavailable"}
    try:
        import cognee

        ds = user_dataset_name(user_id)
        _run_async(cognee.improve(dataset=ds, run_in_background=False), timeout_s=30.0)
        return {"ok": True, "dataset": ds}
    except Exception as exc:
        logger.warning("Cognee improve fallback (user=%s): %s", user_id, exc)
        return {"ok": False, "reason": str(exc)}


def save_memory_record(
    db: Session,
    user_id: str,
    candidate: dict[str, Any],
    sync_to_cognee: bool = True,
) -> UserMemoryRecord:
    """Persist a structured memory with deduplication & conflict resolution.

    - Duplicate (same norm_key + same polarity): refreshes last_confirmed_at & confidence.
    - Conflict (same norm_key + opposite polarity): forgets stale record (DB + Cognee) first.
    """
    nk = _norm_key(
        candidate.get("scope", "attribute"),
        candidate.get("dish_name"),
        candidate.get("restaurant_id"),
        candidate.get("restaurant_name"),
        candidate.get("cuisine"),
        candidate.get("attribute"),
    )
    polarity = candidate.get("polarity", "like")

    existing_rows = (
        db.query(UserMemoryRecord)
        .filter(UserMemoryRecord.user_id == user_id, UserMemoryRecord.norm_key == nk)
        .all()
    )
    for row in existing_rows:
        if row.polarity == polarity:
            row.last_confirmed_at = utcnow()
            row.confidence = min(1.0, max(row.confidence, float(candidate.get("confidence", 0.9))))
            row.text = candidate.get("text", row.text)
            if candidate.get("reason"):
                row.reason = candidate["reason"]
            db.commit()
            db.refresh(row)
            return row
        else:
            # Contradicting preference: forget stale entry before storing the new one
            if sync_to_cognee and row.cognee_data_id:
                _cognee_forget_sync(user_id, data_id=row.cognee_data_id)
            db.delete(row)

    cognee_data_id: str | None = None
    if sync_to_cognee:
        with start_observation(
            name="cognee_remember",
            as_type="span",
            input={"user_id": user_id, "scope": candidate.get("scope"), "polarity": polarity},
        ) as sp:
            cognee_data_id = _cognee_remember_sync(
                user_id,
                f"[{candidate.get('memory_type', 'semantic')}|{candidate.get('source', 'explicit')}] "
                f"{candidate.get('reason') or candidate.get('text')}",
            )
            if sp is not None:
                try:
                    sp.update(output={"cognee_synced": bool(cognee_data_id)})
                except Exception:
                    pass

    rec = UserMemoryRecord(
        id=f"mem_{uuid.uuid4().hex[:16]}",
        user_id=user_id,
        memory_type=candidate.get("memory_type", "semantic"),
        scope=candidate.get("scope", "attribute"),
        polarity=polarity,
        source=candidate.get("source", "explicit"),
        confidence=float(candidate.get("confidence", 0.9)),
        text=str(candidate.get("text", ""))[:400],
        norm_key=nk,
        dish_name=candidate.get("dish_name"),
        restaurant_id=candidate.get("restaurant_id"),
        restaurant_name=candidate.get("restaurant_name"),
        cuisine=candidate.get("cuisine"),
        attribute=candidate.get("attribute"),
        reason=candidate.get("reason"),
        cognee_data_id=cognee_data_id,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


def remember_from_message_background(user_id: str, user_message: str) -> None:
    """Post-response background helper: runs heuristic gate first, then optional LLM fallback."""
    db = SessionLocal()
    try:
        candidates = extract_preference_candidates(db, user_message)
        if not candidates:
            candidates = extract_preference_candidates_with_llm(db, user_message)
        for cand in candidates:
            save_memory_record(db, user_id, cand, sync_to_cognee=True)
    except Exception as exc:
        logger.warning("Background memory extraction failed (user=%s): %s", user_id, exc)
    finally:
        db.close()


def spawn_remember_task(user_id: str, user_message: str) -> None:
    """Fire-and-forget daemon thread so chat latency & Groq TPM are never impacted."""
    if not user_message or len(user_message.strip()) < 8:
        return
    t = threading.Thread(
        target=remember_from_message_background,
        args=(user_id, user_message),
        daemon=True,
    )
    t.start()


def recall_user_memories(
    db: Session,
    user_id: str,
    query: str,
    reserve_cognee_slot: bool | None = None,
) -> dict[str, Any]:
    """Retrieve compact, token-capped soft memories (query-aware PostgreSQL + optional Cognee slot).

    Returns:
      {
        "bullets": list[str],
        "prompt_block": str,
        "recall_ms": int,
        "hits": int,
        "injected_tokens": int,
        "fallback": bool,
        "cognee_used": bool,
      }
    """
    started = time.perf_counter()
    max_items = max(1, int(settings.COGNEE_MAX_RECALL_ITEMS))
    max_tokens = max(20, int(settings.COGNEE_MAX_RECALL_TOKENS))
    use_reserved_slot = (
        settings.COGNEE_RESERVE_SLOT if reserve_cognee_slot is None else reserve_cognee_slot
    )

    with start_observation(
        name="cognee_recall",
        as_type="span",
        input={"user_id": user_id, "query": (query or "")[:120], "cognee_enabled": settings.COGNEE_ENABLED, "reserve_slot": use_reserved_slot},
    ) as sp:
        rows = (
            db.query(UserMemoryRecord)
            .filter(UserMemoryRecord.user_id == user_id)
            .order_by(UserMemoryRecord.last_confirmed_at.desc())
            .limit(max_items * 4)
            .all()
        )
        has_cognee_data = any(bool(r.cognee_data_id) for r in rows)
        db_cap = max(1, max_items - 1) if (settings.COGNEE_ENABLED and has_cognee_data and use_reserved_slot and max_items > 1) else max_items

        # Query-aware ranking: confidence * recency_decay * (1.0 + query_relevance_boost)
        ranked = sorted(
            rows,
            key=lambda r: float(r.confidence) * _recency_decay(r.last_confirmed_at) * max(0.25, 1.0 + _query_relevance_boost(r, query)),
            reverse=True,
        )[:db_cap]

        bullets: list[str] = []
        seen: set[str] = set()
        tokens_used = 0

        for r in ranked:
            tag = f"{r.memory_type}/{r.source}"
            line = f"- [{tag}] {r.reason or r.text}"
            key = line.lower()
            if key in seen:
                continue
            cost = _approx_tokens(line)
            if tokens_used + cost > max_tokens and bullets:
                break
            seen.add(key)
            bullets.append(line)
            tokens_used += cost

        cognee_used = False
        fallback = False
        if settings.COGNEE_ENABLED and has_cognee_data and len(bullets) < max_items:
            snippets, fallback = _cognee_recall_sync(user_id, query or "food preferences", max_items - len(bullets))
            cognee_used = bool(snippets)
            for s in snippets:
                line = f"- [cognee] {s}"
                if line.lower() in seen:
                    continue
                cost = _approx_tokens(line)
                if tokens_used + cost > max_tokens and bullets:
                    break
                seen.add(line.lower())
                bullets.append(line)
                tokens_used += cost

        recall_ms = round((time.perf_counter() - started) * 1000)
        prompt_block = "\n".join(bullets)

        if sp is not None:
            try:
                sp.update(
                    output={
                        "hits": len(bullets),
                        "injected_tokens": tokens_used,
                        "recall_ms": recall_ms,
                        "fallback": fallback,
                        "cognee_used": cognee_used,
                    }
                )
            except Exception:
                pass

    return {
        "bullets": bullets,
        "prompt_block": prompt_block,
        "recall_ms": recall_ms,
        "hits": len(bullets),
        "injected_tokens": tokens_used,
        "fallback": fallback,
        "cognee_used": cognee_used,
    }


def extract_memory_signals_for_user(db: Session, user_id: str) -> list[dict[str, Any]]:
    """Return structured, decay-weighted soft preference signals for get_recommendations().

    Strictly zero LLM calls (~5 ms Neon query). Preserves dish+restaurant specificity.
    """
    rows = (
        db.query(UserMemoryRecord)
        .filter(UserMemoryRecord.user_id == user_id)
        .order_by(UserMemoryRecord.last_confirmed_at.desc())
        .limit(40)
        .all()
    )
    signals: list[dict[str, Any]] = []
    for r in rows:
        decay = _recency_decay(r.last_confirmed_at)
        effective_weight = float(r.confidence) * decay
        if effective_weight < 0.15:
            continue
        signals.append(
            {
                "id": r.id,
                "memory_type": r.memory_type,
                "scope": r.scope,
                "polarity": r.polarity,
                "source": r.source,
                "confidence": r.confidence,
                "effective_weight": round(effective_weight, 3),
                "dish_name": (r.dish_name or "").lower() or None,
                "restaurant_id": r.restaurant_id,
                "restaurant_name": (r.restaurant_name or "").lower() or None,
                "cuisine": (r.cuisine or "").lower() or None,
                "attribute": (r.attribute or "").lower() or None,
                "reason": r.reason or r.text[:80],
            }
        )
    return signals


def list_user_memories(db: Session, user_id: str) -> list[dict[str, Any]]:
    rows = (
        db.query(UserMemoryRecord)
        .filter(UserMemoryRecord.user_id == user_id)
        .order_by(UserMemoryRecord.last_confirmed_at.desc())
        .all()
    )
    return [
        {
            "id": r.id,
            "memory_type": r.memory_type,
            "scope": r.scope,
            "polarity": r.polarity,
            "source": r.source,
            "confidence": round(float(r.confidence), 2),
            "text": r.text,
            "dish_name": r.dish_name,
            "restaurant_id": r.restaurant_id,
            "restaurant_name": r.restaurant_name,
            "cuisine": r.cuisine,
            "attribute": r.attribute,
            "reason": r.reason,
            "cognee_synced": bool(r.cognee_data_id),
            "created_at": r.created_at.isoformat(),
            "last_confirmed_at": r.last_confirmed_at.isoformat(),
        }
        for r in rows
    ]


def forget_memory(db: Session, user_id: str, memory_id: str) -> bool:
    row = (
        db.query(UserMemoryRecord)
        .filter(UserMemoryRecord.id == memory_id, UserMemoryRecord.user_id == user_id)
        .first()
    )
    if not row:
        return False
    with start_observation(
        name="cognee_forget",
        as_type="span",
        input={"user_id": user_id, "memory_id": memory_id},
    ):
        if row.cognee_data_id:
            _cognee_forget_sync(user_id, data_id=row.cognee_data_id)
        db.delete(row)
        db.commit()
    return True


def forget_all_user_memories(db: Session, user_id: str) -> int:
    with start_observation(
        name="cognee_forget",
        as_type="span",
        input={"user_id": user_id, "everything": True},
    ):
        has_cognee = (
            db.query(UserMemoryRecord.id)
            .filter(UserMemoryRecord.user_id == user_id, UserMemoryRecord.cognee_data_id.isnot(None))
            .first()
            is not None
        )
        if has_cognee:
            _cognee_forget_sync(user_id, all_for_user=True)
        count = (
            db.query(UserMemoryRecord)
            .filter(UserMemoryRecord.user_id == user_id)
            .delete(synchronize_session=False)
        )
        db.commit()
    return int(count or 0)


def improve_user_memories(user_id: str) -> dict[str, Any]:
    """Manually or periodically trigger Cognee graph enrichment off the hot path."""
    with start_observation(
        name="cognee_improve",
        as_type="span",
        input={"user_id": user_id},
    ) as sp:
        res = _cognee_improve_sync(user_id)
        if sp is not None:
            try:
                sp.update(output=res)
            except Exception:
                pass
        return res


def generate_user_graph_html(user_id: str) -> str:
    """Export Cognee's interactive D3 knowledge-graph HTML for the authenticated user."""
    if not _configure_cognee():
        raise RuntimeError("Cognee is disabled or unavailable (set COGNEE_ENABLED=true).")
    import cognee

    storage = (
        Path(settings.COGNEE_STORAGE_DIR)
        if settings.COGNEE_STORAGE_DIR
        else Path(__file__).resolve().parents[2] / ".cognee_data"
    )
    storage.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^a-zA-Z0-9_]", "_", user_id)
    out_path = storage / f"graph_{safe}.html"
    res = _run_async(cognee.visualize_graph(str(out_path)), timeout_s=30.0)
    if out_path.exists():
        return out_path.read_text(encoding="utf-8")
    if isinstance(res, str) and "<html" in res.lower():
        return res
    raise RuntimeError("Could not generate knowledge graph HTML.")
