# Twiggy Genie — AI-First Food Ordering over MCP

Order food safely from **any MCP-capable AI assistant** (Claude Desktop, Antigravity, Cursor, MCP Inspector) or Twiggy's own **Genie** web app. Guardrails are enforced deterministically in **Python backend code**, backed by **Neon PostgreSQL**.

---

## Architecture

- **Frontend:** React + Vite + TypeScript + Tailwind CSS (`frontend/`) — Discover, Restaurants/Menu, Dish Customization, Genie Chat (with collapsible tool-call trace & live cart panel), Cart, Explicit Confirmation Modal, Live Order Tracker, and Profile / **MCP Token Generator**.
- **Commerce Backend:** FastAPI + SQLAlchemy 2 + Pydantic v2 (`backend/app/`) connected to **Neon PostgreSQL** (11 tables, seeded with `R001`–`R120` and `D0001`–`D3000`).
- **MCP Server:** **FastMCP** Streamable HTTP endpoint mounted at **`/mcp`** with per-user Bearer authentication and all **8 required tools**.
- **Genie Agent:** Reactive Groq tool-calling loop (`openai/gpt-oss-120b`, automatic fallback to `openai/gpt-oss-20b`) invoking the exact same 8 MCP tool functions.

---

## MCP Tools (`/mcp`)

All tools derive the authenticated `user_id` strictly from the verified Bearer token (`ContextVar`) — never from tool arguments.

| Tool | Purpose |
| :--- | :--- |
| `search_restaurants` | Filter by city, cuisine, rating, price band, open status; sanitizes untrusted descriptions |
| `get_menu` | Filter by diet (`veg`/`jain`/`eggetarian`/`nonveg`), allergens, price, and spice level |
| `add_to_cart` | Hard-enforces closed-restaurant, diet, and allergen guardrails |
| `view_cart` | Returns authenticated user's cart & recalculated totals |
| `preview_order` | Re-verifies guardrails and issues a short-lived SHA-256 cart-bound `confirmation_id` |
| `place_order` | Requires valid, unexpired, unconsumed `confirmation_id` (plus `extra_approved=true` above ₹2,000) |
| `track_order` | Returns persisted status for user-owned order |
| `cancel_order` | Cancels eligible user-owned orders and logs an `order_events` record |

---

## How to Get a Test Token

### 1. Automated Evaluation Token (`POST /api/eval/token`)
Creates a fresh isolated user with the supplied profile and returns a Bearer JWT usable on `/mcp`:

```bash
curl -X POST http://127.0.0.1:8001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:
```json
{
  "token": "<jwt_bearer_token>"
}
```

### 2. Personal External Client Token (`POST /api/auth/mcp-token`)
Logged-in users can also generate, copy-once, list, and revoke SHA-256 hashed `twg_live_...` tokens straight from **Profile → MCP API** in the web UI, with pre-filled Streamable HTTP config JSON for Claude Desktop / Antigravity / Cursor:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:8001/mcp/",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

---

## Running Locally

### Backend
```powershell
cd d:\twiggy
# Configure .env with DATABASE_URL, JWT_SECRET_KEY, GROQ_API_KEY, GROQ_MODEL, GROQ_FALLBACK_MODEL
backend\.venv\Scripts\python.exe scripts\seed_db.py
cd backend
.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8001
```

### Frontend
```powershell
cd d:\twiggy\frontend
npm install
npm run dev
```

Open `http://localhost:5173`. API docs live at `http://127.0.0.1:8001/docs`.

---

## Tests & Evaluations

### Pytest Suite (9/9 Passed)
```powershell
backend\.venv\Scripts\pytest.exe backend\tests\test_guardrails_and_api.py -v
```
Covers seeded dataset counts, `/mcp` Bearer auth & all 8 tools, personal MCP token creation & revocation, diet guardrails (`veg`, `jain`, `eggetarian`), allergen blocking, closed-restaurant blocking, prompt-injection sanitization across all 120 restaurants, confirmation ID cart-hash binding & replay protection, cross-user isolation, order lifecycle advancement, and `> ₹2,000` extra-approval enforcement.

### M6 End-to-End Evaluation Results (`evaluations/run_evals.py`)

Executed **25 sample intents** from `twiggy_genie_v1/intents.json` end-to-end against the live FastAPI + Groq Genie Agent + Neon PostgreSQL backend, verifying **actual backend cart/order state** (not just LLM text).

| Metric | Run 1 (Initial) | Run 2 (Schema + Backoff) | Run 3 (`get_recommendations`) | Run 4 (Latest w/ Langfuse) |
| :--- | :--- | :--- | :--- | :--- |
| **Task Success** | 21 / 25 (`84.0%`) | 25 / 25 (`100.0%`) | 25 / 25 (`100.0%`) | **25 / 25 (`100.0%`)** |
| **Constraint Violations** | 0 safety (4 `HTTP_500`) | 0 | 0 | **0** |
| **Avg Tool Calls** | 1.32 | 1.76 | 1.16 | **0.84** *(↓ 52%)* |
| **Avg Latency** | 3,164 ms | 5,756 ms | 7,353 ms | **5,551 ms** |
| **Tokens (in / out)** | 41,139 / 8,166 | 63,591 / 9,773 | 74,230 / 11,081 | **60,003 / 8,756** |
| **Estimated Cost (USD)** | $0.01107 | $0.0154 | $0.01778 | **$0.01425** |

Full per-intent results: [evaluations/results.json](evaluations/results.json).

### What Failed & What We Changed (Eval Iteration Log)
1. **Payload bloat & timeout (`#02` 44.5s, `#05` timeout):** `search_restaurants` returned up to 25 kitchens and `get_menu` returned all 25 dishes per call. Trimmed to top **8** restaurants and top **10** dishes + added `max_turns=4`.
2. **Nullable JSON Schema bug (`#05` `HTTP_500`):** Groq passed `null` for optional `get_menu` integers (`max_price`, `max_spice_level`). Updated tool schemas to allow `"null"` and stripped `None` args before dispatch.
3. **Groq 8k TPM rate limit (`#17`, `#23`, `#24` `HTTP_500`):** Added bounded `429` retry/backoff inside `_call_groq_with_fallback` and 1.5s inter-intent pacing in `run_evals.py`.

---

## Documentation
- [architecture.md](architecture.md) — System design, 11-table schema, ordering workflow
- [harness.md](harness.md) — Runtime & development guardrails, auth harness, eval criteria
- [techstacks.md](techstacks.md) — Stack choices, config, repository layout
