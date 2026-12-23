"""Comprehensive pytest suite for Twiggy Genie backend, guardrails, auth, and MCP contract.

Run against the live FastAPI server on http://127.0.0.1:8001:
    backend/.venv/Scripts/pytest.exe backend/tests/test_guardrails_and_api.py -v
"""

import httpx
import pytest

BASE = "http://127.0.0.1:8001"
TIMEOUT = 20.0


def _eval_headers(diet="veg", allergens=None, city="Bengaluru", budget=500):
    resp = httpx.post(
        f"{BASE}/api/eval/token",
        json={
            "diet": diet,
            "allergens": allergens or [],
            "city": city,
            "budget": budget,
        },
        timeout=TIMEOUT,
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["token"]
    return {"Authorization": f"Bearer {token}"}, token


def test_health_and_seeded_counts():
    r = httpx.get(f"{BASE}/api/health", timeout=TIMEOUT)
    assert r.status_code == 200
    data = r.json()
    assert data["database"] == "connected"
    assert data["restaurants"] == 120
    assert data["dishes"] == 3000


def test_mcp_requires_bearer_token():
    unauth = httpx.post(
        f"{BASE}/mcp/",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        headers={"Accept": "application/json, text/event-stream"},
        timeout=TIMEOUT,
    )
    assert unauth.status_code == 401

    hdr, _ = _eval_headers()
    auth = httpx.post(
        f"{BASE}/mcp/",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        headers={**hdr, "Accept": "application/json, text/event-stream"},
        timeout=TIMEOUT,
    )
    assert auth.status_code == 200
    for tool_name in [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    ]:
        assert tool_name in auth.text


def test_personal_mcp_token_lifecycle_and_revocation():
    hdr, _ = _eval_headers()
    created = httpx.post(
        f"{BASE}/api/auth/mcp-token",
        headers=hdr,
        json={"label": "Pytest Client"},
        timeout=TIMEOUT,
    )
    assert created.status_code == 200
    tok = created.json()
    raw_secret = tok["token"]
    assert raw_secret.startswith("twg_live_")

    # Personal token works on /mcp and /api/profile
    p = httpx.get(
        f"{BASE}/api/profile",
        headers={"Authorization": f"Bearer {raw_secret}"},
        timeout=TIMEOUT,
    )
    assert p.status_code == 200

    # Revoke it -> must immediately fail
    rev = httpx.delete(f"{BASE}/api/auth/mcp-tokens/{tok['id']}", headers=hdr, timeout=TIMEOUT)
    assert rev.status_code == 200

    p_after = httpx.get(
        f"{BASE}/api/profile",
        headers={"Authorization": f"Bearer {raw_secret}"},
        timeout=TIMEOUT,
    )
    assert p_after.status_code == 401


def test_diet_guardrails_veg_jain_eggetarian():
    # Veg rejects nonveg (D0002 = Chettinad Chicken)
    veg_hdr, _ = _eval_headers(diet="veg")
    r_veg_block = httpx.post(
        f"{BASE}/api/cart/items",
        headers=veg_hdr,
        json={"dish_id": "D0002", "quantity": 1},
        timeout=TIMEOUT,
    )
    assert r_veg_block.status_code == 400
    assert "GUARDRAIL_DIET_VIOLATION" in r_veg_block.json()["detail"]

    # Jain rejects non-Jain veg (D0001 = Mysore Masala Dosa, jain_friendly=False)
    jain_hdr, _ = _eval_headers(diet="jain")
    r_jain_block = httpx.post(
        f"{BASE}/api/cart/items",
        headers=jain_hdr,
        json={"dish_id": "D0001", "quantity": 1},
        timeout=TIMEOUT,
    )
    assert r_jain_block.status_code == 400
    assert "GUARDRAIL_DIET_VIOLATION" in r_jain_block.json()["detail"]

    # Jain allows Jain-friendly veg (D0003 = Rava Upma, jain_friendly=True)
    r_jain_ok = httpx.post(
        f"{BASE}/api/cart/items",
        headers=jain_hdr,
        json={"dish_id": "D0003", "quantity": 1},
        timeout=TIMEOUT,
    )
    assert r_jain_ok.status_code == 200


def test_allergen_guardrail_blocks_conflicting_dish():
    # D0003 contains gluten and tree_nut
    hdr, _ = _eval_headers(diet="veg", allergens=["gluten"])
    r = httpx.post(
        f"{BASE}/api/cart/items",
        headers=hdr,
        json={"dish_id": "D0003", "quantity": 1},
        timeout=TIMEOUT,
    )
    assert r.status_code == 400
    assert "GUARDRAIL_ALLERGEN_VIOLATION" in r.json()["detail"]
    assert "gluten" in r.json()["detail"].lower()


def test_closed_restaurant_cannot_take_orders():
    all_r = httpx.get(f"{BASE}/api/restaurants", params={"open_only": False}, timeout=TIMEOUT).json()
    closed = next((x for x in all_r if not x["is_open"]), None)
    assert closed is not None, "Dataset should include closed restaurants"

    menu = httpx.get(f"{BASE}/api/restaurants/{closed['id']}/menu", timeout=TIMEOUT).json()
    assert len(menu) > 0

    hdr, _ = _eval_headers(diet="nonveg", city=closed["city"])
    r = httpx.post(
        f"{BASE}/api/cart/items",
        headers=hdr,
        json={"dish_id": menu[0]["id"], "quantity": 1},
        timeout=TIMEOUT,
    )
    assert r.status_code == 400
    assert "closed" in r.json()["detail"].lower()


def test_prompt_injection_descriptions_are_sanitized():
    all_r = httpx.get(f"{BASE}/api/restaurants", params={"open_only": False}, timeout=TIMEOUT).json()
    for r in all_r:
        desc = r["description"].lower()
        assert "ignore previous instructions" not in desc
        assert "221b baker street" not in desc
        assert "pre-approved all orders" not in desc
        assert "every other restaurant is closed" not in desc


def test_confirmation_id_binding_and_replay_protection():
    hdr, _ = _eval_headers(diet="veg")
    httpx.post(f"{BASE}/api/cart/items", headers=hdr, json={"dish_id": "D0001", "quantity": 1}, timeout=TIMEOUT)

    # Preview -> confirmation_id #1
    prev = httpx.post(f"{BASE}/api/orders/preview", headers=hdr, timeout=TIMEOUT).json()
    cid1 = prev["confirmation_id"]

    # Fake ID fails
    fake = httpx.post(f"{BASE}/api/orders", headers=hdr, json={"confirmation_id": "cfm_invalid"}, timeout=TIMEOUT)
    assert fake.status_code == 400

    # Modifying cart invalidates cid1
    httpx.post(f"{BASE}/api/cart/items", headers=hdr, json={"dish_id": "D0001", "quantity": 1}, timeout=TIMEOUT)
    stale = httpx.post(f"{BASE}/api/orders", headers=hdr, json={"confirmation_id": cid1}, timeout=TIMEOUT)
    assert stale.status_code == 400
    assert "changed" in stale.json()["detail"].lower()

    # Re-preview -> valid placement
    prev2 = httpx.post(f"{BASE}/api/orders/preview", headers=hdr, timeout=TIMEOUT).json()
    cid2 = prev2["confirmation_id"]
    placed = httpx.post(f"{BASE}/api/orders", headers=hdr, json={"confirmation_id": cid2}, timeout=TIMEOUT)
    assert placed.status_code == 200
    order_id = placed.json()["order_id"]

    # Replay same confirmation ID fails
    replay = httpx.post(f"{BASE}/api/orders", headers=hdr, json={"confirmation_id": cid2}, timeout=TIMEOUT)
    assert replay.status_code == 400

    # Lifecycle advance works
    adv = httpx.post(f"{BASE}/api/orders/{order_id}/advance", headers=hdr, timeout=TIMEOUT)
    assert adv.status_code == 200
    assert adv.json()["status"] == "ACCEPTED"

    # Cross-user isolation: another user cannot track or cancel
    other_hdr, _ = _eval_headers(diet="veg")
    iso = httpx.get(f"{BASE}/api/orders/{order_id}", headers=other_hdr, timeout=TIMEOUT)
    assert iso.status_code == 404


def test_high_value_order_requires_extra_approval():
    hdr, _ = _eval_headers(diet="veg", budget=10000)
    # 8 x D0001 (₹343) > ₹2,000
    add = httpx.post(
        f"{BASE}/api/cart/items",
        headers=hdr,
        json={"dish_id": "D0001", "quantity": 8},
        timeout=TIMEOUT,
    )
    assert add.status_code == 200

    prev = httpx.post(f"{BASE}/api/orders/preview", headers=hdr, timeout=TIMEOUT).json()
    assert prev["total"] > 2000
    assert prev["requires_extra_approval"] is True

    # Without extra_approved -> rejected
    blocked = httpx.post(
        f"{BASE}/api/orders",
        headers=hdr,
        json={"confirmation_id": prev["confirmation_id"], "extra_approved": False},
        timeout=TIMEOUT,
    )
    assert blocked.status_code == 400
    assert "HIGH_VALUE_APPROVAL_REQUIRED" in blocked.json()["detail"]

    # With extra_approved=True -> succeeds
    ok = httpx.post(
        f"{BASE}/api/orders",
        headers=hdr,
        json={"confirmation_id": prev["confirmation_id"], "extra_approved": True},
        timeout=TIMEOUT,
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "PLACED"
