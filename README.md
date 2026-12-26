# Twiggy Genie — AI-First Food Ordering over MCP

Order food safely from **any MCP-capable AI assistant** (Claude Desktop, Antigravity, Cursor, MCP Inspector) or Twiggy's own **Genie** web app with **Live Voice** and **5-Layer Long-Term Memory**. Every dietary, allergen, budget, and checkout guardrail is enforced deterministically in **Python backend code**, backed by **Neon PostgreSQL**.

---

## Key Capabilities

* **MCP-Native Commerce (`/mcp`):** 13 FastMCP Streamable HTTP tools (`search_restaurants`, `get_menu`, `get_recommendations`, `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`, `preview_order`, `place_order`, `list_recent_orders`, `track_order`, `cancel_order`) with Bearer auth (`twg_live_...` or JWT).
* **Deterministic Safety Guardrails:**
  * Enforces `veg`, `jain`, `eggetarian`, and `nonveg` diets + dataset & **fuzzy custom allergens** (e.g., `panner` → blocks `Paneer`) in Python.
  * Sanitizes prompt-injection payloads across all 120 restaurant descriptions.
  * Enforces ask-before-adding (`GUARDRAIL_ASK_FIRST`), cart-bound `confirmation_id` expiry/replay protection, and `> ₹2,000` extra approval.
* **5-Layer Memory + Cognee Knowledge Graph:**
  * **Profile**, **Transactional**, **Order History (`+22/+12`)**, **Multi-Chat Working State** (`history[-12:]`, `[Shown dishes]`, `pending_action`, rolling summary), and **Cognee v1.6.19 + `user_memories`** (dish+restaurant-specific negative feedback, conflict override, recency decay, query-aware recall, LLM acidity fallback, and embedded **View Knowledge Graph** UI).
* **Sarvam AI Live Voice & Hinglish:**
  * Real-time WebSocket speech-to-speech (`saaras:v4` translate STT + `bulbul:v3` TTS with auto `en-IN`/`hi-IN` routing), progressive text streaming, and cooperative `threading.Event` barge-in cancellation.
* **Twiggy Pay Demo Gateway & Live Order SSE:**
  * Review → UPI / Card / Netbanking / COD sandbox checkout → Payment Succeeded receipt → real-time `PLACED → DELIVERED` SSE tracker.
* **Langfuse v5 Observability:**
  * End-to-end traces (`genie_agent_chat`, nested `cognee_recall`, `mcp:*`, `sarvam_stt`/`tts`), custom deterministic scores, thumbs-up/down `user_feedback`, and filtered LLM-as-a-Judge.

---

## Verified Evaluation & Benchmark Results

| Suite | Scope | Result | Key Metrics |
| :--- | :--- | :---: | :--- |
| **Pytest Suite** | [test_guardrails_and_api.py](backend/tests/test_guardrails_and_api.py) + [test_memory_and_conversations.py](backend/tests/test_memory_and_conversations.py) | **`16 / 16` PASS** | Auth, MCP isolation, diets, allergens, injection, replay, multi-chat CRUD, conflict override |
| **M6 End-to-End Evals** | [evaluations/run_evals.py](evaluations/run_evals.py) (25 intents) | **`25 / 25` (`100.0%`)** | **`0` violations** · `1.28` avg tool calls · `7,980 ms` avg · `$0.02105 USD` total |
| **Memory A/B Eval** | [evaluations/run_memory_evals.py](evaluations/run_memory_evals.py) (`COGNEE_ENABLED=true`) | **`5 / 5` (`100.0%`)** | Dish-specific feedback, cross-session recall, conflict override, guardrail precedence |
| **Multi-User A/B Benchmark** | [evaluations/run_multiuser_ab_eval.py](evaluations/run_multiuser_ab_eval.py) (5 personas × 4 sessions) | **`+20.0 pp` Hit@3 lift** | `60% → 80%` Hit@3 · **`100%`** memory accuracy · **`0` leaks** · `251 ms` p50 recall |
| **20-Persona Weight Calibration** | [evaluations/run_20persona_calibration.py](evaluations/run_20persona_calibration.py) | **`+15.0 pp` Hit@3 lift** | `45% → 60%` Hit@3 (`Strong` preset) · **`0` violations** across 6 cities & 4 diets |
| **Zero-LLM Fast-Path** | In-process router in [genie.py](backend/app/agent/genie.py) | **`11 / 11` PASS** | **`0–1 ms`** & **`0` tokens** on greetings, thanks, and off-topic trivia |

Full per-intent eval output: [evaluations/results.json](evaluations/results.json).

---

## Running Locally

### 1. Configure `.env`
Copy `.env.example` to `.env` and set `DATABASE_URL` (Neon PostgreSQL), `JWT_SECRET_KEY`, `GROQ_API_KEY`, and optionally `LANGFUSE_*`, `SARVAM_API_KEY`, and `COGNEE_ENABLED=true`.

### 2. Backend (FastAPI + FastMCP on `:8001`)
```powershell
cd d:\twiggy
backend\.venv\Scripts\python.exe scripts\seed_db.py
cd backend
.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8001
```

### 3. Frontend (React + Vite on `:5173`)
```powershell
cd d:\twiggy\frontend
npm install
npm run dev
```

Open `http://localhost:5173`. API docs live at `http://127.0.0.1:8001/docs`.

---

## Connecting External MCP Clients (Claude Desktop / Cursor / Antigravity)

Sign up or log in on `http://localhost:5173` → **Profile & MCP → MCP API** to generate a personal `twg_live_...` token, then add:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:8001/mcp/",
      "headers": {
        "Authorization": "Bearer <YOUR_TWG_LIVE_TOKEN>"
      }
    }
  }
}
```

---

## Running Tests & Evaluations

```powershell
# All 16 backend unit & integration tests
backend\.venv\Scripts\pytest.exe backend\tests\test_guardrails_and_api.py backend\tests\test_memory_and_conversations.py -v

# 25-intent live end-to-end eval
backend\.venv\Scripts\python.exe evaluations\run_evals.py

# Memory & multi-user A/B benchmarks
backend\.venv\Scripts\python.exe evaluations\run_memory_evals.py
backend\.venv\Scripts\python.exe evaluations\run_multiuser_ab_eval.py
backend\.venv\Scripts\python.exe evaluations\run_20persona_calibration.py
```

---

## Repository Layout

```text
twiggy/
├── backend/
│   ├── app/
│   │   ├── agent/genie.py              # Zero-LLM fast-path + Groq tool loop + cooperative cancel
│   │   ├── api/routes.py               # REST & SSE endpoints
│   │   ├── api/voice_ws.py             # Live WebSocket voice + barge-in streaming
│   │   ├── auth/security.py            # Argon2id, JWT, SHA-256 MCP tokens
│   │   ├── mcp/server.py               # FastMCP /mcp server (13 tools)
│   │   ├── models/entities.py          # 14 SQLAlchemy PostgreSQL models
│   │   └── services/
│   │       ├── commerce.py             # Guardrails, cart, previews, orders
│   │       ├── recommendations.py      # Deterministic personalized scorer
│   │       ├── chat_history.py         # Multi-chat DB + working-state summary
│   │       ├── memory.py               # Cognee v1.6.19 + user_memories 5th layer
│   │       └── voice.py                # Sarvam AI STT/TTS + auto language routing
│   └── tests/                          # 16 pytest tests
├── frontend/                           # React + TypeScript + Tailwind UI
├── evaluations/                        # End-to-end, memory & 20-persona benchmarks
├── scripts/                            # DB seeder & Claude Desktop MCP bridge
├── ARCHITECTURE.md                     # Detailed system architecture & schemas
├── harness.md                          # Guardrail & evaluation harness rules
└── techstacks.md                       # Tech stack & configuration reference
```
