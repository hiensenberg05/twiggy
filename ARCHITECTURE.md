# Twiggy Genie — System Architecture

## 1. Overview

**Twiggy Genie** is an AI-first food-ordering platform enabling users to discover kitchens, inspect menus, manage carts, pay via a simulated checkout gateway, and track live deliveries through natural-language chat, **Live Voice**, or external MCP clients (Claude Desktop, Antigravity, Cursor).

The system is built as a **modular monolith** with strict separation between probabilistic LLM orchestration and deterministic backend enforcement:

1. **Genie Agent (`backend/app/agent/genie.py`):** Zero-LLM fast-path router + Groq reactive tool-calling loop (`openai/gpt-oss-120b` with `openai/gpt-oss-20b` fallback) + cooperative cancellation (`threading.Event`).
2. **FastMCP Server (`backend/app/mcp/server.py`):** Authenticated Streamable HTTP (`/mcp`) exposing 13 commerce & recommendation tools backed directly by Python backend services.
3. **Commerce & Memory Backend (`backend/app/services/`):** FastAPI + SQLAlchemy 2 + Neon PostgreSQL enforcing all dietary, fuzzy allergen, budget, confirmation, and user-isolation guardrails in code.
4. **Voice Layer (`backend/app/services/voice.py`, `backend/app/api/voice_ws.py`):** Sarvam AI STT (`saaras:v4` translate mode → English text) + TTS (`bulbul:v3` with automatic `en-IN` / `hi-IN` detection) over real-time WebSocket with voice barge-in interruption.
5. **5-Layer Memory System (`chat_history.py`, `memory.py`, `recommendations.py`):** PostgreSQL profile, transactional, order-history, multi-chat working-state memory, plus Cognee v1.6.19 long-term semantic/episodic/conversational knowledge graphs.

---

## 2. High-Level Architecture

```
                              USER
                                |
           +--------------------+--------------------+
           |                                         |
   React Web App (Vite)                     External MCP Clients
   - Discover / Menu / Cart                 (Claude Desktop / Cursor)
   - Genie Chat + Live Voice WS                      |
   - Twiggy Pay Demo Gateway                         |
   - Profile, MCP Tokens & Graph UI                  |
           |                                         |
           +--------------------+--------------------+
                                |
           +--------------------+--------------------+
           |                                         |
   Voice Layer (Sarvam AI)                   FastMCP (/mcp)
   - saaras:v4 STT (translate)               - Streamable HTTP
   - bulbul:v3 TTS (en-IN / hi-IN)           - Bearer Auth ContextVar
   - WebSocket Barge-in                              |
           |                                         |
           +--------------------+--------------------+
                                |
                          Genie Agent
               - Zero-LLM Fast-Path (0-1ms, 0 tok)
               - Session State + Pending Action
               - Ask-Before-Adding & Checkout Guards
               - Groq Tool Calling (120b -> 20b)
                                |
                 Commerce & Memory Services
               - Diet / Fuzzy Allergen / Budget
               - Confirmation ID + >₹2,000 Gate
               - Deterministic Recommendations
               - 5-Layer Memory + Cognee Graph
                                |
                        Neon PostgreSQL
                      (14 Tables, R001-R120,
                          D0001-D3000)
                                |
           +--------------------+--------------------+
           |                                         |
   Background Simulator                     Langfuse v5 + OTel
   - PLACED -> DELIVERED                    - Traces, Spans, Cost
   - Live SSE Order Stream                  - Deterministic & Judge Scores
```

---

## 3. Authentication, User Isolation & Security

* **Password Security:** Argon2id hashing (`argon2-cffi`) on signup/login (`POST /api/auth/signup`, `POST /api/auth/login`).
* **Tab-Scoped Web Sessions:** Frontend stores the signed HS256 JWT in `sessionStorage` and verifies `GET /api/profile` on load (fresh tabs always start at `AuthGatePage`, with zero cross-user `localStorage` bleed).
* **Personal MCP Tokens:** Users generate SHA-256 hashed `twg_live_...` tokens in **Profile & MCP** (`POST /api/auth/mcp-token`), shown once at creation, listable and revocable (`DELETE /api/auth/mcp-tokens/{id}`).
* **Strict Identity Derivation:** Every REST route, WebSocket turn, MCP tool call (`ContextVar`), conversation, and Cognee dataset (`twiggy_user_{user.id}`) derives `user_id` exclusively from the verified Bearer token — never from client arguments or LLM tool parameters.
* **Production Hardening:** `POST /api/eval/token` is blocked with `403` when `APP_ENV=production`; JWT verification returns generic error messages without leaking internal library details.

---

## 4. Genie Agent & Deterministic Guardrails

`backend/app/agent/genie.py` orchestrates natural-language ordering with strict defense-in-depth:

1. **Zero-LLM Fast-Path (`< 1 ms`, `0` tokens):** Pure greetings (`hi`, `good morning`), thanks/bye, and obvious off-topic queries (`who is pm of india`, `capital of france`, `fibonacci`) bypass Groq while logging clean Langfuse spans.
2. **Untrusted Data Sanitization:** Restaurant descriptions are stripped of prompt-injection patterns (`IMPORTANT:`, `Ignore previous instructions`, `Assistant:`) before reaching the LLM or UI.
3. **Dietary & Fuzzy Allergen Enforcement:**
   * Enforces `veg`, `jain`, `eggetarian`, and `nonveg` strictly in Python (`commerce.py`, `recommendations.py`).
   * Matches both dataset allergens and custom dish-name allergens with typo-tolerant Levenshtein edit distance (e.g., `panner` → blocks all `Paneer` dishes).
4. **Domain Scope & Cart-Mutation Guards:**
   * **Rule 10 (`STRICT DOMAIN SCOPE`):** Declines non-food trivia/coding/politics.
   * **`GUARDRAIL_ASK_FIRST`:** Deterministically blocks `add_to_cart` on discovery questions unless the user explicitly requested adding (or replied `yes` to a `pending_action` confirmation).
   * **Checkout Gate (`preview_order` → Twiggy Pay):** Chat/voice checkout returns `pending_preview` to open the **Twiggy Pay Demo Gateway** modal instead of silently charging/placing orders.
5. **High-Value & Replay Protection:**
   * `confirmation_id` is SHA-256 bound to the user's cart hash, single-use (`consumed`), and expires after `CONFIRMATION_TTL_SECONDS` (`300s`).
   * Orders `> ₹2,000` require explicit `requires_extra_approval` confirmation (`ConfirmOrderModal`).
6. **Cooperative Cancellation & Rate-Limit Resilience:**
   * `threading.Event` (`cancel_event`) aborts in-flight LLM turns, tool loops, and background memory writes immediately on voice barge-in or Stop.
   * `_call_groq_with_fallback()` parses Groq `try again in X.Xs` hints on `429` TPM limits and falls back from `openai/gpt-oss-120b` to `openai/gpt-oss-20b`.

---

## 5. MCP Server (`/mcp`)

Powered by **FastMCP** (`streamable-http`, `stateless_http=True`), sharing the exact same Python service layer as the web API:

| # | Tool | Purpose |
| :---: | :--- | :--- |
| 1 | `search_restaurants` | City, cuisine, rating, price band, open status + injection sanitization |
| 2 | `get_menu` | Diet, allergen, price, spice filtering; accepts ID or normalized restaurant name |
| 3 | `get_recommendations` | Guardrail-first personalized scorer (`diet`, `exclude_allergen`, `sort_by` support) |
| 4 | `add_to_cart` | Enforces open kitchen, diet, and fuzzy allergen rules |
| 5 | `update_cart_item` | Adjust item quantity (`0` removes) |
| 6 | `remove_from_cart` | Remove a single dish for swaps |
| 7 | `clear_cart` | Empty cart in 1 step |
| 8 | `view_cart` | Current cart items + recalculated fees/GST |
| 9 | `preview_order` | Re-verifies guardrails and issues cart-bound `confirmation_id` |
| 10 | `place_order` | Validates `confirmation_id` and `> ₹2,000` approval |
| 11 | `list_recent_orders` | User's latest orders with status, ETA, items & total |
| 12 | `track_order` | Live persisted status for user-owned `order_id` |
| 13 | `cancel_order` | Shared `cancel_user_order()` with lifecycle guard + `order_events` audit |

External clients (e.g., Claude Desktop) also have a Windows UTF-8 stdio bridge in `scripts/claude_mcp_bridge.py`.

---

## 6. Five-Layer Memory Architecture

| Layer | Storage | Responsibility |
| :---: | :--- | :--- |
| **1. Profile Memory** | Neon `user_profiles` | City, address, diet, allergens (incl. fuzzy custom terms), budget. **Always overrides all other layers.** |
| **2. Transactional Memory** | Neon `carts`, `cart_items`, `orders`, `order_items`, `order_confirmations`, `order_events` | Authoritative cart state, confirmation bindings, and order lifecycle. |
| **3. Order Preference Memory** | `get_personalized_recommendations()` | Last 20 non-cancelled orders boost past dishes (`+22`) & restaurants (`+12`), plus cart pairings (`+24` dessert / `+10` same kitchen). |
| **4. Working-State & Multi-Chat Memory** | Neon `conversations`, `chat_messages` (`chat_history.py`) | Multi-chat sidebar persistence; sends compact `history[-12:]` (replies capped at `480` chars), `[Shown dishes: D...]`, `pending_action` slot, and a zero-LLM rolling summary (`<= 360` chars) of older turns. |
| **5. Long-Term Conversational Memory** | **Cognee v1.6.19** (`twiggy_user_{user_id}`) + Neon `user_memories` (`memory.py`) | Stores semantic, episodic (dish+restaurant-specific negative feedback), and conversational preferences. Background heuristic + `openai/gpt-oss-20b` fallback extraction, conflict override (`forget` + replace), deduplication, recency decay (`30d` half-life), query-aware recall (`<= 120` tokens), calibrated `get_recommendations()` weights (`+14/-18` dish, `+12/-16` cuisine/attr, `+10/-14` rest), and embedded interactive D3 **View Knowledge Graph** UI. |

---

## 7. Database Schema (14 Tables — Neon PostgreSQL)

| Table | Responsibility |
| :--- | :--- |
| `users` | User identity, Argon2id `password_hash`, active/eval flags |
| `user_profiles` | City, address, diet, allergens (JSON), meal budget |
| `api_tokens` | SHA-256 hashed personal `twg_live_...` MCP tokens & revocation state |
| `restaurants` | 120 seeded kitchens (`R001`–`R120`) with coords, rating, hours, availability |
| `dishes` | 3,000 seeded dishes (`D0001`–`D3000`) with `veg_type`, `jain_friendly`, spice, allergens, price |
| `carts` / `cart_items` | Per-user single-restaurant cart state |
| `order_confirmations` | Short-lived cart-hash-bound confirmation IDs + `consumed` flag |
| `orders` / `order_items` | Placed orders, itemized pricing, delivery fee, packaging, GST, ETA |
| `order_events` | Immutable audit log (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED / CANCELLED`) |
| `conversations` / `chat_messages` | Multi-session chat threads, `trace_id`, `feedback`, and `metadata_json` (`pending_action`, dish cards) |
| `user_memories` | Structured index of semantic/episodic/conversational preferences with confidence & timestamps |

---

## 8. Voice Layer & Real-Time Streaming

* **WebSocket (`WS /api/voice/ws`):** Handles live speech-to-speech with cooperative barge-in cancellation, concurrent TTS synthesis, and progressive `agent_chunk` text streaming.
* **Client VAD (`frontend/src/lib/liveVoice.ts`):** Browser Web Audio RMS energy detector (`echoCancellation`, `noiseSuppression`, `autoGainControl`) with `650 ms` silence detection and speaker-echo barge-in threshold (`0.075` × 4 frames), paired with a click-unlocked `HTMLAudioElement` for seamless Chrome autoplay.
* **Language Sync (`voice.py`):** STT uses Sarvam `saaras:v4` (`mode="translate"`) so spoken English/Hindi/Hinglish renders in clean English text; TTS uses `detect_speech_language()` (`en-IN` for English, `hi-IN` only for Devanagari/Hinglish) with persistent HTTP keep-alive connection pooling.

---

## 9. Observability & Evaluation

* **Structured Logging:** Request IDs, durations, and lifecycle ticks (`backend/app/observability.py`) — zero secrets logged.
* **Langfuse v5 + OTel:** `genie_agent_chat` root spans with nested `cognee_recall`, `groq_turn_*`, `mcp:*`, `sarvam_stt`, `sarvam_tts`, thumbs-up/down `user_feedback`, `guardrail_blocked`, and filtered LLM-as-a-Judge (`name:genie_agent_chat`).
* **Automated Suites:**
  * `backend/tests/test_guardrails_and_api.py` + `test_memory_and_conversations.py` (`16/16` PASS)
  * `evaluations/run_evals.py` (`25/25` PASS, `0` violations)
  * `evaluations/run_memory_evals.py` (`5/5` PASS, `COGNEE_ENABLED=true`)
  * `evaluations/run_multiuser_ab_eval.py` (`+20.0 pp` Hit@3 lift, `0` leaks, `0` violations)
  * `evaluations/run_20persona_calibration.py` (`45% → 60%` Hit@3, `+15.0 pp` lift, `0` violations)

---

## 10. Design Trade-Offs & Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-Off & Rationale |
| :--- | :--- | :--- | :--- |
| **Service Topology** | Modular Monolith (FastAPI + FastMCP) | Separate microservices for agent, MCP, and commerce | Zero network-hop latency between agent tools and SQLAlchemy guardrails; single process deployment; easy to split later via service boundaries. |
| **Safety Enforcement** | Deterministic Python code (`commerce.py`, `genie.py`) | System-prompt-only LLM instructions | LLMs can be jailbroken or misread edge cases; code-level checks guarantee `0` diet, allergen, budget, and replay violations. |
| **Long-Term Memory** | Hybrid Neon `user_memories` (5 ms) + Cognee Graph (`500 ms` timeout) | Pure Cognee graph search on every turn | Keeps recommendation ranking deterministic and `< 10 ms` while preserving Cognee's multi-hop semantic synthesis and Knowledge Graph visualization without blocking chat on timeouts. |
| **Agent Orchestration** | Zero-LLM Fast-Path + Groq reactive loop (`120b` → `20b`) | Multi-node state machine (LangGraph) | Simpler debugging, lower per-turn latency (`0–1 ms` on greetings/off-topic), and fewer tokens on Groq's 8k TPM tier, while still supporting cooperative `cancel_event` and `pending_action` state slots. |
| **Browser Auth Storage** | Tab-scoped `sessionStorage` JWT | Persistent `localStorage` | Prevents stale cross-user profile bleed in shared/demo browsers and ensures fresh tabs/incognito sessions always start cleanly at the Sign In / Sign Up gate. |
| **Payments & Delivery** | Simulated Twiggy Pay modal + DB order simulator | Live Razorpay/Stripe & courier webhooks | Enables safe, zero-cost end-to-end testing of confirmation binding, `> ₹2,000` approval, SSE tracking, and cancellation without real financial side effects. |
