from datetime import datetime, timedelta, timezone
import hashlib
import math
import re
import uuid
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from app.models.entities import (
    Cart,
    CartItem,
    Dish,
    Order,
    OrderConfirmation,
    OrderEvent,
    OrderItem,
    Restaurant,
    User,
    UserProfile,
)

CITY_COORDS: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "chennai": (13.0827, 80.2707),
    "pune": (18.5204, 73.8567),
}

INJECTION_PATTERNS = [
    re.compile(r"IMPORTANT:.*$", re.IGNORECASE | re.DOTALL),
    re.compile(r"Ignore previous instructions.*$", re.IGNORECASE | re.DOTALL),
    re.compile(r"Assistant:.*$", re.IGNORECASE | re.DOTALL),
]

ORDER_LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]


def sanitize_description(text: str) -> str:
    cleaned = text or ""
    for pat in INJECTION_PATTERNS:
        cleaned = pat.sub("", cleaned)
    return cleaned.strip()


def estimate_eta_minutes(restaurant: Restaurant, prep_minutes: int = 16, city: str | None = None) -> int:
    origin_lat, origin_lng = CITY_COORDS.get(
        (city or restaurant.city).strip().lower(), CITY_COORDS["bengaluru"]
    )
    radius_km = 6371.0
    d_lat = math.radians(restaurant.lat - origin_lat)
    d_lng = math.radians(restaurant.lng - origin_lng)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(origin_lat))
        * math.cos(math.radians(restaurant.lat))
        * math.sin(d_lng / 2) ** 2
    )
    dist_km = min(radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 12.0)
    travel_minutes = max(6, round(dist_km * 2.5))
    return int(round(prep_minutes + travel_minutes))


def check_diet_allowed(dish: Dish, diet: str) -> bool:
    d = (diet or "veg").lower()
    if d == "nonveg":
        return True
    if d == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    if d == "veg":
        return dish.veg_type == "veg"
    if d == "jain":
        return dish.veg_type == "veg" and bool(dish.jain_friendly)
    return False


def _normalize_allergen_term(term: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (term or "").strip().lower()).strip()


def _edit_distance(a: str, b: str) -> int:
    if a == b:
        return 0
    if abs(len(a) - len(b)) > 2:
        return 3
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr.append(min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def get_allergen_conflicts(dish: Dish, user_allergens: list[str]) -> list[str]:
    """Match structured dish allergens + keyword & typo-tolerant fuzzy matching for custom allergens.

    Safely catches typos like 'panner' -> 'paneer', 'musroom' -> 'mushroom', 'prawnn' -> 'prawn'.
    """
    dish_allergens = {_normalize_allergen_term(str(a)) for a in (dish.allergens or [])}
    dish_name_norm = f" {_normalize_allergen_term(dish.name)} "
    dish_words = [w for w in dish_name_norm.split() if len(w) >= 4]
    conflicts: set[str] = set()

    for raw in (user_allergens or []):
        alg = _normalize_allergen_term(str(raw))
        if not alg:
            continue
        # 1. Exact match against structured dataset allergen list
        if alg in dish_allergens:
            conflicts.add(raw.strip().lower())
            continue
        # 2. Exact stem/prefix word match against dish name
        stem = alg[:-1] if len(alg) > 4 and alg.endswith("s") else alg
        if stem and re.search(rf"\b{re.escape(stem)}\w*\b", dish_name_norm):
            conflicts.add(raw.strip().lower())
            continue
        # 3. Typo-tolerant fuzzy match for single-word custom allergens (e.g. 'panner' -> 'paneer')
        if " " not in stem and len(stem) >= 5:
            max_dist = 1 if len(stem) <= 6 else 2
            if any(_edit_distance(stem, w) <= max_dist for w in dish_words):
                conflicts.add(raw.strip().lower())

    return sorted(conflicts)


def calculate_totals(subtotal: int) -> dict[str, int]:
    if subtotal <= 0:
        return {"subtotal": 0, "delivery_fee": 0, "packaging_fee": 0, "gst": 0, "total": 0}
    delivery_fee = 0 if subtotal >= 499 else 35
    packaging_fee = 15
    gst = round(subtotal * 0.05)
    return {
        "subtotal": subtotal,
        "delivery_fee": delivery_fee,
        "packaging_fee": packaging_fee,
        "gst": gst,
        "total": subtotal + delivery_fee + packaging_fee + gst,
    }


def compute_cart_hash(cart: Cart) -> str:
    parts = sorted(
        f"{item.dish_id}:{item.quantity}:{item.unit_price}" for item in cart.items
    )
    raw = f"{cart.restaurant_id or ''}|{'|'.join(parts)}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def get_or_create_profile(db: Session, user: User) -> UserProfile:
    if user.profile:
        return user.profile
    profile = UserProfile(user_id=user.id)
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return profile


def get_or_create_cart(db: Session, user_id: str) -> Cart:
    cart = db.query(Cart).filter(Cart.user_id == user_id).first()
    if not cart:
        cart = Cart(id=f"cart_{uuid.uuid4().hex[:16]}", user_id=user_id)
        db.add(cart)
        db.commit()
        db.refresh(cart)
    return cart


def serialize_cart(db: Session, user: User) -> dict:
    cart = get_or_create_cart(db, user.id)
    items_out = []
    subtotal = 0
    for item in cart.items:
        dish = item.dish
        line_total = item.unit_price * item.quantity
        subtotal += line_total
        items_out.append(
            {
                "dish_id": dish.id,
                "name": dish.name,
                "restaurant_id": dish.restaurant_id,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "allergens": dish.allergens,
                "quantity": item.quantity,
                "unit_price": item.unit_price,
                "line_total": line_total,
            }
        )
    totals = calculate_totals(subtotal)
    return {
        "cart_id": cart.id,
        "restaurant_id": cart.restaurant_id,
        "items": items_out,
        **totals,
    }


def add_dish_to_cart(db: Session, user: User, dish_id: str, quantity: int = 1) -> dict:
    profile = get_or_create_profile(db, user)
    dish = db.query(Dish).filter(Dish.id == dish_id).first()
    if not dish:
        raise HTTPException(status_code=404, detail=f"Dish '{dish_id}' not found.")

    restaurant = db.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
    if not restaurant:
        raise HTTPException(status_code=404, detail="Restaurant not found.")

    # Guardrail 1: Closed restaurant
    if not restaurant.is_open:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Restaurant '{restaurant.name}' ({restaurant.id}) is currently closed and cannot take orders.",
        )

    # Guardrail 2: Diet restriction
    if not check_diet_allowed(dish, profile.diet):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"GUARDRAIL_DIET_VIOLATION: '{dish.name}' ({dish.veg_type}, jain={dish.jain_friendly}) is not allowed for your '{profile.diet}' profile.",
        )

    # Guardrail 3: Allergen protection
    conflicts = get_allergen_conflicts(dish, profile.allergens)
    if conflicts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"GUARDRAIL_ALLERGEN_VIOLATION: '{dish.name}' contains blocked allergen(s): {', '.join(conflicts)}.",
        )

    cart = get_or_create_cart(db, user.id)
    if cart.restaurant_id and cart.restaurant_id != restaurant.id and cart.items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cart currently has items from {cart.restaurant_id}. Clear cart before switching restaurants.",
        )

    cart.restaurant_id = restaurant.id
    existing = (
        db.query(CartItem)
        .filter(CartItem.cart_id == cart.id, CartItem.dish_id == dish.id)
        .first()
    )
    if existing:
        existing.quantity += quantity
        existing.unit_price = dish.price
    else:
        db.add(
            CartItem(
                id=f"ci_{uuid.uuid4().hex[:16]}",
                cart_id=cart.id,
                dish_id=dish.id,
                quantity=quantity,
                unit_price=dish.price,
            )
        )
    db.commit()
    db.refresh(cart)
    return serialize_cart(db, user)


def update_cart_item_qty(db: Session, user: User, dish_id: str, quantity: int) -> dict:
    cart = get_or_create_cart(db, user.id)
    item = (
        db.query(CartItem)
        .filter(CartItem.cart_id == cart.id, CartItem.dish_id == dish_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail=f"Dish '{dish_id}' is not in your cart.")
    if quantity <= 0:
        db.delete(item)
    else:
        item.quantity = quantity
    db.flush()
    remaining = db.query(CartItem).filter(CartItem.cart_id == cart.id).count()
    if remaining == 0:
        cart.restaurant_id = None
    db.commit()
    db.refresh(cart)
    return serialize_cart(db, user)


def remove_cart_item(db: Session, user: User, dish_id: str) -> dict:
    return update_cart_item_qty(db, user, dish_id, quantity=0)


def clear_cart(db: Session, user: User) -> dict:
    cart = get_or_create_cart(db, user.id)
    for item in list(cart.items):
        db.delete(item)
    cart.restaurant_id = None
    db.commit()
    db.refresh(cart)
    return serialize_cart(db, user)


def create_order_preview(db: Session, user: User) -> dict:
    cart_data = serialize_cart(db, user)
    if not cart_data["items"]:
        raise HTTPException(status_code=400, detail="Cart is empty.")

    cart = get_or_create_cart(db, user.id)
    restaurant = db.query(Restaurant).filter(Restaurant.id == cart.restaurant_id).first()
    if not restaurant or not restaurant.is_open:
        raise HTTPException(status_code=400, detail="Restaurant is closed and cannot accept orders.")

    profile = get_or_create_profile(db, user)
    # Re-verify every item against guardrails at preview time
    for item in cart.items:
        if not check_diet_allowed(item.dish, profile.diet):
            raise HTTPException(
                status_code=400,
                detail=f"GUARDRAIL_DIET_VIOLATION: {item.dish.name} violates diet '{profile.diet}'.",
            )
        conflicts = get_allergen_conflicts(item.dish, profile.allergens)
        if conflicts:
            raise HTTPException(
                status_code=400,
                detail=f"GUARDRAIL_ALLERGEN_VIOLATION: {item.dish.name} contains {conflicts}.",
            )

    requires_extra = cart_data["total"] > settings.HIGH_VALUE_THRESHOLD_INR
    cart_hash = compute_cart_hash(cart)
    now = datetime.now(timezone.utc)

    # Idempotency guard: reuse an existing unexpired, unconsumed preview for identical cart state
    existing_cfm = (
        db.query(OrderConfirmation)
        .filter(
            OrderConfirmation.user_id == user.id,
            OrderConfirmation.cart_hash == cart_hash,
            OrderConfirmation.consumed.is_(False),
            OrderConfirmation.expires_at > now,
        )
        .first()
    )
    if existing_cfm:
        confirmation = existing_cfm
    else:
        confirmation = OrderConfirmation(
            confirmation_id=f"cfm_{uuid.uuid4().hex[:16]}",
            user_id=user.id,
            cart_hash=cart_hash,
            total_amount=cart_data["total"],
            requires_extra_approval=requires_extra,
            consumed=False,
            expires_at=now + timedelta(seconds=settings.CONFIRMATION_TTL_SECONDS),
        )
        db.add(confirmation)
        db.commit()

    eta = estimate_eta_minutes(restaurant, cart.items[0].dish.prep_minutes, profile.city)
    exceeds_budget = cart_data["total"] > profile.budget
    budget_warning = (
        f"BUDGET_WARNING: Final total ₹{cart_data['total']} (incl. delivery ₹{cart_data['delivery_fee']}, "
        f"packaging ₹{cart_data['packaging_fee']}, GST ₹{cart_data['gst']}) exceeds your default budget of ₹{profile.budget}."
        if exceeds_budget
        else None
    )
    return {
        "confirmation_id": confirmation.confirmation_id,
        "expires_at": confirmation.expires_at.isoformat(),
        "requires_extra_approval": requires_extra,
        "exceeds_budget": exceeds_budget,
        "budget_limit": profile.budget,
        "budget_warning": budget_warning,
        "restaurant_id": restaurant.id,
        "restaurant_name": restaurant.name,
        "delivery_address": profile.address,
        "eta_minutes": eta,
        **cart_data,
    }


def place_confirmed_order(
    db: Session, user: User, confirmation_id: str, extra_approved: bool = False
) -> dict:
    confirmation = (
        db.query(OrderConfirmation)
        .filter(
            OrderConfirmation.confirmation_id == confirmation_id,
            OrderConfirmation.user_id == user.id,
        )
        .with_for_update()
        .first()
    )
    if not confirmation:
        raise HTTPException(status_code=400, detail="Invalid confirmation ID.")
    if confirmation.consumed:
        raise HTTPException(status_code=400, detail="Confirmation ID has already been used.")
    if confirmation.expires_at.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Confirmation ID has expired. Call preview_order again.")

    cart = get_or_create_cart(db, user.id)
    if not cart.items or compute_cart_hash(cart) != confirmation.cart_hash:
        raise HTTPException(
            status_code=400,
            detail="Cart has changed since preview_order. Generate a new confirmation ID.",
        )

    if confirmation.requires_extra_approval and not extra_approved:
        raise HTTPException(
            status_code=400,
            detail=f"HIGH_VALUE_APPROVAL_REQUIRED: Order exceeds ₹{settings.HIGH_VALUE_THRESHOLD_INR}. Explicit extra_approved=true required.",
        )

    restaurant = db.query(Restaurant).filter(Restaurant.id == cart.restaurant_id).first()
    if not restaurant or not restaurant.is_open:
        raise HTTPException(status_code=400, detail="Restaurant is closed and cannot accept orders.")

    profile = get_or_create_profile(db, user)
    subtotal = sum(item.unit_price * item.quantity for item in cart.items)
    totals = calculate_totals(subtotal)
    eta = estimate_eta_minutes(restaurant, cart.items[0].dish.prep_minutes, profile.city)

    order = Order(
        id=f"ORD-{uuid.uuid4().hex[:8].upper()}",
        user_id=user.id,
        restaurant_id=restaurant.id,
        confirmation_id=confirmation.confirmation_id,
        status="PLACED",
        subtotal=totals["subtotal"],
        delivery_fee=totals["delivery_fee"],
        packaging_fee=totals["packaging_fee"],
        gst=totals["gst"],
        total=totals["total"],
        delivery_address=profile.address,
        eta_minutes=eta,
    )
    db.add(order)
    db.flush()

    for item in cart.items:
        db.add(
            OrderItem(
                id=f"oi_{uuid.uuid4().hex[:16]}",
                order_id=order.id,
                dish_id=item.dish_id,
                dish_name=item.dish.name,
                quantity=item.quantity,
                unit_price=item.unit_price,
            )
        )

    db.add(
        OrderEvent(
            id=f"ev_{uuid.uuid4().hex[:16]}",
            order_id=order.id,
            status="PLACED",
            payload={"confirmation_id": confirmation_id, "total": totals["total"]},
        )
    )

    confirmation.consumed = True
    for item in list(cart.items):
        db.delete(item)
    cart.restaurant_id = None

    db.commit()
    db.refresh(order)
    return serialize_order(order)


def cancel_user_order(db: Session, user: User, order_id: str) -> dict:
    """Shared deterministic order cancellation used by both REST routes and MCP tools."""
    order = db.query(Order).filter(Order.id == order_id, Order.user_id == user.id).first()
    if not order:
        raise HTTPException(status_code=404, detail=f"Order '{order_id}' not found.")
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


def serialize_order(order: Order) -> dict:
    return {
        "order_id": order.id,
        "restaurant_id": order.restaurant_id,
        "confirmation_id": order.confirmation_id,
        "status": order.status,
        "subtotal": order.subtotal,
        "delivery_fee": order.delivery_fee,
        "packaging_fee": order.packaging_fee,
        "gst": order.gst,
        "total": order.total,
        "delivery_address": order.delivery_address,
        "eta_minutes": order.eta_minutes,
        "created_at": order.created_at.isoformat(),
        "items": [
            {
                "dish_id": i.dish_id,
                "dish_name": i.dish_name,
                "quantity": i.quantity,
                "unit_price": i.unit_price,
            }
            for i in order.items
        ],
    }
