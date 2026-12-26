"""Specialized deterministic recommendation engine for Twiggy Genie.

Scores dishes using:
1. Hard guardrails (open restaurants only, user diet incl. eggetarian/jain, allergens).
2. User prompt cues (budget, spice, ETA, cuisine, keywords).
3. Current cart context (same-restaurant smart pairings: dessert/main complements).
4. Past order history (G2: 'Your Usual' boost from Neon PostgreSQL).
5. Time-of-day context (breakfast / lunch / evening snack / dinner).

Zero extra LLM cost, ~20ms DB execution, 100% guardrail-safe, deduplicated by base dish name.
"""

from datetime import datetime
import re
from typing import Any
from sqlalchemy.orm import Session

from app.config import settings
from app.models.entities import Dish, Order, Restaurant, User
from app.services.commerce import (
    check_diet_allowed,
    estimate_eta_minutes,
    get_allergen_conflicts,
    get_or_create_cart,
    get_or_create_profile,
    sanitize_description,
)
from app.services.memory import extract_memory_signals_for_user

TIME_CUISINE_BOOST: dict[str, set[str]] = {
    "breakfast": {"South Indian", "Healthy"},
    "lunch": {"Biryani", "North Indian", "South Indian", "Healthy"},
    "evening": {"Street Food", "Chinese", "Desserts"},
    "dinner": {"North Indian", "Biryani", "Chinese", "Seafood"},
}

DESSERT_KEYWORDS = ("gulab", "rasmalai", "brownie", "custard", "chikki")


def _meal_period(hour: int | None = None) -> str:
    h = hour if hour is not None else datetime.now().hour
    if 5 <= h < 11:
        return "breakfast"
    if 11 <= h < 16:
        return "lunch"
    if 16 <= h < 19:
        return "evening"
    return "dinner"


def _base_dish_name(name: str) -> str:
    return re.sub(r"\s*\([^)]+\)\s*$", "", name or "").strip().lower()


def _is_dessert(name: str) -> bool:
    n = name.lower()
    return any(k in n for k in DESSERT_KEYWORDS)


def get_personalized_recommendations(
    db: Session,
    user: User,
    query: str = "",
    cuisine: str | None = None,
    max_price: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    max_eta: int | None = None,
    limit: int = 5,
    diet: str | None = None,
    exclude_allergen: str | None = None,
    sort_by: str | None = None,
    memory_signals: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    profile = get_or_create_profile(db, user)
    cart = get_or_create_cart(db, user.id)
    q_low = (query or "").strip().lower()
    # Allow optional diet tightening (e.g. veg -> jain), NEVER relaxing a stricter profile diet!
    diet_rank = {"jain": 4, "veg": 3, "eggetarian": 2, "nonveg": 1}
    effective_diet = profile.diet
    if diet and diet.strip().lower() in diet_rank:
        req_diet = diet.strip().lower()
        if diet_rank[req_diet] >= diet_rank.get(profile.diet.lower(), 3):
            effective_diet = req_diet
    elif "jain" in q_low and diet_rank.get(profile.diet.lower(), 3) <= diet_rank["jain"]:
        effective_diet = "jain"
    if memory_signals is None:
        try:
            memory_signals = extract_memory_signals_for_user(db, user.id)
        except Exception:
            memory_signals = []

    # Parse natural-language constraints (English + Hinglish) from query if caller didn't pass explicit args
    if max_price is None:
        m_budget = re.search(
            r"(?:under|below|within|max|<=?)\s*₹?\s*(\d{2,5})|₹?\s*(\d{2,5})\s*(?:ke\s+andar|tak|se\s+kam|budget)",
            q_low,
        )
        effective_max_price = (
            int(m_budget.group(1) or m_budget.group(2)) if m_budget else profile.budget
        )
    else:
        effective_max_price = max_price

    if max_eta is None:
        m_eta = re.search(
            r"(?:in|within|under)\s*(\d{1,3})\s*(?:min|mins|minutes)|(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|ke\s+andar)",
            q_low,
        )
        effective_max_eta = int(m_eta.group(1) or m_eta.group(2)) if m_eta else None
    else:
        effective_max_eta = max_eta

    wants_spicy = bool(re.search(r"\b(spicy|hot|teekha|tikha|mirchi|fiery|masaledar|chatpata)\b", q_low))
    wants_mild = bool(re.search(r"\b(mild|light|less spicy|not spicy|subtle|halka|kam teekha|sada)\b", q_low))
    effective_min_spice = min_spice if min_spice is not None else (3 if wants_spicy else None)
    effective_max_spice = max_spice if max_spice is not None else (2 if wants_mild else None)

    # Extra allergen mentions in explicit arg or prompt text (English + Hinglish)
    blocked_allergens = [a.lower() for a in (profile.allergens or [])]
    if exclude_allergen:
        for part in re.split(r"[,;/]+", str(exclude_allergen)):
            p_clean = part.strip().lower()
            if p_clean and p_clean not in blocked_allergens:
                blocked_allergens.append(p_clean)
    for alg in ("peanut", "dairy", "gluten", "shellfish", "egg", "soy", "tree_nut"):
        if re.search(
            rf"\b(?:no|without|avoid|allergic to|bina|mat daalna)\s+{alg}s?\b|\b{alg}s?\s+(?:bina|mat|nahi|nhi)\b",
            q_low,
        ):
            if alg not in blocked_allergens:
                blocked_allergens.append(alg)

    # Past order history for G2 "Your Usual" boost
    past_orders = (
        db.query(Order)
        .filter(Order.user_id == user.id, Order.status != "CANCELLED")
        .order_by(Order.created_at.desc())
        .limit(20)
        .all()
    )
    past_restaurant_counts: dict[str, int] = {}
    past_dish_bases: set[str] = set()
    for o in past_orders:
        past_restaurant_counts[o.restaurant_id] = past_restaurant_counts.get(o.restaurant_id, 0) + 1
        for oi in o.items:
            past_dish_bases.add(_base_dish_name(oi.dish_name))

    # Current cart context for smart pairing
    cart_rest_id = cart.restaurant_id if cart.items else None
    cart_dish_bases = {_base_dish_name(ci.dish.name) for ci in cart.items}
    cart_has_dessert = any(_is_dessert(ci.dish.name) for ci in cart.items)

    # Fetch open restaurants in user's city
    r_query = db.query(Restaurant).filter(
        Restaurant.city.ilike(profile.city),
        Restaurant.is_open.is_(True),
    )
    if cuisine and cuisine.lower() != "all":
        c_low = cuisine.strip().lower()
        if c_low == "indian":
            r_query = r_query.filter(
                Restaurant.cuisine.in_(["North Indian", "South Indian", "Biryani", "Street Food"])
            )
        else:
            r_query = r_query.filter(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    open_restaurants = r_query.all()
    rest_map = {r.id: r for r in open_restaurants}

    if not rest_map:
        return {
            "city": profile.city,
            "meal_period": _meal_period(),
            "count": 0,
            "recommendations": [],
        }

    dishes = db.query(Dish).filter(Dish.restaurant_id.in_(list(rest_map.keys()))).all()
    period = _meal_period()
    period_cuisines = TIME_CUISINE_BOOST.get(period, set())

    # Meaningful query keywords
    stop_words = {
        "order", "something", "under", "below", "within", "minutes", "minute", "mins",
        "that", "arrives", "want", "please", "give", "show", "have", "with", "without",
        "from", "food", "meal", "vegetarian", "jain", "nonveg", "spicy", "mild", "light",
        "no", "for", "the", "and", "near", "fast", "best", "good", "cheap", "budget",
    }
    keywords = [w for w in re.split(r"[^a-z0-9]+", q_low) if len(w) >= 3 and w not in stop_words and not w.isdigit()]

    keyword_matches_found = 0
    scored: list[tuple[float, dict[str, Any]]] = []
    for d in dishes:
        r = rest_map.get(d.restaurant_id)
        if not r:
            continue
        # Hard guardrails
        if not check_diet_allowed(d, effective_diet):
            continue
        if blocked_allergens and get_allergen_conflicts(d, blocked_allergens):
            continue
        if d.price > effective_max_price:
            continue
        if effective_min_spice is not None and d.spice_level < effective_min_spice:
            continue
        if effective_max_spice is not None and d.spice_level > effective_max_spice:
            continue

        eta = estimate_eta_minutes(r, d.prep_minutes, profile.city)
        if effective_max_eta is not None and eta > effective_max_eta:
            continue

        score = d.rating * 10.0 + r.rating * 4.0
        reasons: list[str] = []

        # Past order memory ("Your Usual")
        base = _base_dish_name(d.name)
        if base in past_dish_bases:
            score += 22
            reasons.append("Your usual pick")
        elif d.restaurant_id in past_restaurant_counts:
            score += 12
            reasons.append(f"Ordered from {r.name} before")

        # Current cart pairing
        if cart_rest_id and d.restaurant_id == cart_rest_id and base not in cart_dish_bases:
            if not cart_has_dessert and _is_dessert(d.name):
                score += 24
                reasons.append("Sweet pairing with your cart")
            else:
                score += 10
                reasons.append("Same kitchen as your cart")

        # Time-of-day suitability
        if r.cuisine in period_cuisines:
            score += 8
            reasons.append(f"Great for {period}")

        # Keyword relevance
        hay = f"{d.name} {r.name} {r.cuisine}".lower()
        kw_hits = [kw for kw in keywords if kw in hay]
        if kw_hits:
            keyword_matches_found += 1
            score += 28 * len(kw_hits)
            reasons.append(f"Matches '{kw_hits[0]}'")

        if eta <= 25:
            score += 6
            reasons.append(f"Fast delivery ({eta} min)")

        if wants_spicy and d.spice_level >= 4:
            score += 10
            reasons.append(f"Extra spicy ({d.spice_level}/5)")

        # Fifth memory layer: experimental soft-preference nudges (strictly after hard guardrails)
        memory_delta = 0.0
        dish_low = d.name.lower()
        rest_low = r.name.lower()
        cuis_low = r.cuisine.lower()
        for sig in memory_signals:
            w = float(sig.get("effective_weight", 1.0))
            scope = sig.get("scope")
            is_like = sig.get("polarity") == "like"
            matched = False
            delta = 0.0

            if scope == "dish" and sig.get("dish_name"):
                s_dish = sig["dish_name"]
                if s_dish in dish_low:
                    s_rid = sig.get("restaurant_id")
                    s_rname = sig.get("restaurant_name")
                    # Dish-specific feedback tied to a restaurant ONLY affects that restaurant!
                    if s_rid or s_rname:
                        rest_hit = (s_rid and s_rid == r.id) or (s_rname and s_rname in rest_low)
                        if rest_hit:
                            matched = True
                            delta = (settings.MEMORY_WEIGHT_DISH_LIKE if is_like else settings.MEMORY_WEIGHT_DISH_DISLIKE) * w
                    else:
                        matched = True
                        delta = (settings.MEMORY_WEIGHT_DISH_LIKE if is_like else settings.MEMORY_WEIGHT_DISH_DISLIKE) * w
            elif scope == "restaurant":
                s_rid = sig.get("restaurant_id")
                s_rname = sig.get("restaurant_name")
                if (s_rid and s_rid == r.id) or (s_rname and s_rname in rest_low):
                    matched = True
                    delta = (settings.MEMORY_WEIGHT_RESTAURANT_LIKE if is_like else settings.MEMORY_WEIGHT_RESTAURANT_DISLIKE) * w
            elif scope == "cuisine" and sig.get("cuisine") and sig["cuisine"] in cuis_low:
                matched = True
                delta = (settings.MEMORY_WEIGHT_CUISINE_LIKE if is_like else settings.MEMORY_WEIGHT_CUISINE_DISLIKE) * w
            elif scope == "attribute" and sig.get("attribute"):
                attr = sig["attribute"]
                if attr == "spicy":
                    if (is_like and d.spice_level >= 4) or (not is_like and d.spice_level >= 4):
                        matched = True
                        delta = (settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE if is_like else settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE) * w
                elif attr == "mild":
                    if is_like and d.spice_level <= 2:
                        matched = True
                        delta = settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE * w
                elif attr == "quick":
                    if is_like and eta <= 25:
                        matched = True
                        delta = settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE * w
                elif attr == "crispy":
                    if any(k in dish_low for k in ("dosa", "vada", "bhature", "samosa", "roll", "chaat", "puri")):
                        matched = True
                        delta = (settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE if is_like else settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE) * w
                elif attr == "oily":
                    if any(k in dish_low for k in ("bhature", "fry", "fried", "biryani", "paratha", "pakora", "butter")):
                        matched = True
                        delta = (settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE if is_like else settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE) * w
                elif attr == "sweet":
                    if _is_dessert(d.name):
                        matched = True
                        delta = (settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE if is_like else settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE) * w
                elif attr == "light" or attr == "healthy":
                    if cuis_low == "healthy" or any(k in dish_low for k in ("idli", "soup", "salad", "khichdi", "bowl", "dal")):
                        matched = True
                        delta = (settings.MEMORY_WEIGHT_ATTRIBUTE_LIKE if is_like else settings.MEMORY_WEIGHT_ATTRIBUTE_DISLIKE) * w

            if matched and abs(delta) > 0.01:
                memory_delta += delta
                if is_like:
                    reasons.append(f"Matched memory: {sig.get('reason', 'preference')}")
                else:
                    reasons.append(f"Adjusted: {sig.get('reason', 'past feedback')}")

        # Cap total memory nudge so soft preferences never drown out relevance or order history
        memory_delta = max(-18.0, min(16.0, memory_delta))
        score += memory_delta

        if not reasons:
            reasons.append(f"Top-rated {r.cuisine} pick")

        scored.append(
            (
                score,
                {
                    "id": d.id,
                    "restaurant_id": r.id,
                    "restaurant_name": r.name,
                    "cuisine": r.cuisine,
                    "description": sanitize_description(r.description),
                    "name": d.name,
                    "veg_type": d.veg_type,
                    "jain_friendly": d.jain_friendly,
                    "spice_level": d.spice_level,
                    "allergens": d.allergens,
                    "price": d.price,
                    "prep_minutes": d.prep_minutes,
                    "rating": d.rating,
                    "eta_minutes": eta,
                    "reasons": reasons[:3],
                    "score": round(score, 1),
                },
            )
        )

    # Support explicit sorting ('cheapest' / 'price_asc' / 'rating_desc') with score default
    eff_sort = (sort_by or "").strip().lower()
    if not eff_sort:
        if any(k in q_low for k in ("cheapest", "lowest price", "sabse sasta")):
            eff_sort = "price_asc"
        elif any(k in q_low for k in ("highest rated", "top rated", "best rated")):
            eff_sort = "rating_desc"
    if eff_sort == "price_asc":
        scored.sort(key=lambda x: (x[1]["price"], -x[1]["rating"]))
    elif eff_sort == "rating_desc":
        scored.sort(key=lambda x: (-x[1]["rating"], x[1]["price"]))
    else:
        scored.sort(key=lambda x: x[0], reverse=True)

    # Deduplicate by base dish name so every card is distinct
    results: list[dict[str, Any]] = []
    seen_bases: set[str] = set()
    for _, item in scored:
        b = _base_dish_name(item["name"])
        if b in seen_bases:
            continue
        seen_bases.add(b)
        results.append(item)
        if len(results) >= max(1, min(limit, 10)):
            break

    blocked_reason: str | None = None
    if keywords and keyword_matches_found == 0:
        conflict_bits = [f"diet='{profile.diet}'"]
        if blocked_allergens:
            conflict_bits.append(f"allergens={blocked_allergens}")
        blocked_reason = (
            f"No match for '{query.strip()}' because your profile enforces "
            f"{', '.join(conflict_bits)} and max total/price ₹{effective_max_price}. "
            "Showing safe alternatives instead."
        )

    return {
        "city": profile.city,
        "diet": profile.diet,
        "blocked_allergens": blocked_allergens,
        "max_price": effective_max_price,
        "max_eta": effective_max_eta,
        "meal_period": period,
        "cart_restaurant_id": cart_rest_id,
        "past_orders_considered": len(past_orders),
        "memory_signals_applied": len(memory_signals),
        "keyword_blocked": bool(blocked_reason),
        "message": blocked_reason,
        "count": len(results),
        "recommendations": results,
    }
