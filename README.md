# Twiggy Genie — AI-First Food Ordering over MCP

Order food safely from **any MCP-capable AI assistant** (Claude Desktop, Antigravity, Cursor, MCP Inspector) or Twiggy's own **Genie** web app with **Live Voice** and **5-Layer Long-Term Memory**. Every dietary, allergen, budget, and checkout guardrail is enforced deterministically in **Python backend code**, backed by **Neon PostgreSQL**.

> **Live Deployed App:** [https://twiggy-jsr1.onrender.com/](https://twiggy-jsr1.onrender.com/)  
> *Note: On the live Render Free deployment, `COGNEE_ENABLED=false` due to Render's 512 MB RAM memory constraint (`fastembed` + Cognee graph engine require ~450–700 MB RAM). All 5-layer memory capabilities—cross-session preference recall, conflict overrides, recency decay, and personalized recommendation scoring—remain fully active via Neon PostgreSQL (`user_memories`). Set `COGNEE_ENABLED=true` locally or on a 2 GB+ RAM instance to enable the Cognee Knowledge Graph UI.*

---

## Documentation & Technical Report

* **Technical Report (10 pages, PDF):** [docs/Twiggy_Genie_Technical_Report.pdf](docs/Twiggy_Genie_Technical_Report.pdf) ([LaTeX source](docs/Twiggy_Genie_Technical_Report.tex))
* **System Architecture & Trade-Offs:** [ARCHITECTURE.md](ARCHITECTURE.md)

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

## Feature Status

| Feature | Status | Notes |
| :--- | :---: | :--- |
| **MCP Server (`/mcp`, 13 tools)** | Live | Streamable HTTP, Bearer auth (`twg_live_...` / JWT), strict user isolation |
| **Deterministic Guardrails** | Live | Diet, fuzzy allergen (`panner` → `Paneer`), prompt-injection sanitization, `GUARDRAIL_ASK_FIRST`, cart-bound `confirmation_id`, `> ₹2,000` gate |
| **5-Layer Memory + Cognee Graph** | Live (Postgres) / Optional (Cognee) | Profile, transactional, order history, working-state summary, and `user_memories` live on all tiers; Cognee Knowledge Graph UI is disabled on Render Free (`COGNEE_ENABLED=false`) due to the 512 MB RAM limit |
| **Live Voice & Hinglish** | Live | WebSocket STT (`saaras:v4` `translit`) + TTS (`bulbul:v3` `en-IN`/`hi-IN`) + per-turn Hinglish language matching + barge-in cancellation |
| **Twiggy Pay Checkout** | Simulated | Interactive UPI / Card / Netbanking / COD demo gateway modal + receipt |
| **Order Lifecycle Tracker** | Simulated | Background simulator + real-time SSE (`PLACED → DELIVERED`) + manual advance/cancel |
| **Langfuse v5 Observability** | Live (Optional) | Traces, spans, cost, `user_feedback`, and filtered LLM-as-a-Judge |

---

## Test Logins & Demo Access

`scripts/seed_db.py` seeds 120 restaurants and 3,000 dishes without hardcoding user credentials into the repository:

* **Web App (Incognito / Fresh Tab):** Open the app and click **Sign Up** to create a test account in seconds with your chosen city, diet (`veg` / `jain` / `eggetarian` / `nonveg`), allergens, and meal budget.
* **Automated / Dev Evaluation Token:** When `APP_ENV=development`, `POST /api/eval/token` issues a scoped test JWT for `evaluations/` scripts (blocked with `403` in `APP_ENV=production`).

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

### 4. Combined Docker / Render Deployment
```powershell
docker build -t twiggy-genie .
docker run -p 8001:8001 --env-file .env twiggy-genie
```
On **Render**, create a **Web Service** from this repository with **Environment: Docker** (uses root `Dockerfile`), set `APP_ENV=production` plus your `.env` secrets (`DATABASE_URL`, `JWT_SECRET_KEY`, `GROQ_API_KEY`, etc.), and set Health Check Path to `/api/health`.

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

---

## AI Usage Log

| Phase / Role | Model / Tool | How It Was Used |
| :--- | :--- | :--- |
| **Development & Debugging** | Antigravity (Gemini) | Architecture design, FastAPI/FastMCP/React scaffolding, guardrail & memory debugging, code/security audit, pytest & benchmark suite authoring |
| **Runtime Agent** | Groq (`openai/gpt-oss-120b` + `20b` fallback) | Natural-language tool calling, recommendation synthesis, and episodic acidity memory fallback |
| **Voice Pipeline** | Sarvam AI (`saaras:v4` + `bulbul:v3`) | Speech-to-English translation STT and bilingual `en-IN` / `hi-IN` TTS |
| **Knowledge Graph** | Cognee v1.6.19 (`BAAI/bge-small-en-v1.5`) | Local fastembed embeddings + graph entity/relationship extraction |
| **Observability & Eval** | Langfuse v5 LLM-as-a-Judge | Trace-level quality scoring alongside deterministic Python assertion suites |
