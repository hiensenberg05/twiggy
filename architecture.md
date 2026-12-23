# Twiggy Genie — System Architecture

## 1. Overview

Twiggy Genie is an AI-powered food-ordering platform that lets users discover restaurants, explore menus, manage carts, place orders and track deliveries through natural-language conversations.

The system has three primary components:

1. **Genie Agent:** Understands requests and orchestrates tool calls.
2. **MCP Server:** Exposes authenticated commerce tools through FastMCP.
3. **Commerce Backend:** Handles authentication, business logic, validation, database operations and orders.

The initial architecture is a modular monolith with clear component boundaries.

## 2. High-Level Architecture

```
                         USER
                           |
              +------------+------------+
              |                         |
        Genie Web App             External AI Clients
              |                         |
              +------------+------------+
                           |
                      Genie Agent
                (Groq + Tool Calling)
                           |
                    MCP Streamable HTTP
                           |
                       FastMCP
                           |
                Authentication + Dispatch
                           |
                   Commerce Backend
                       FastAPI
                           |
        +------------------+------------------+
        |                  |                  |
   User/Profile       Restaurant/Menu      Cart/Order
     Services           Services           Services
        |                  |                  |
        +------------------+------------------+
                           |
                       PostgreSQL
                    (Local Database)
                           |
                    Order Event Records
                           |
                  Background Worker
                           |
                 Order Status Simulator
                           |
                      Tracking API
                           |
                    SSE / Frontend


                  CROSS-CUTTING SYSTEMS

             Runtime Harness
             - Authentication
             - User isolation
             - Rule-based guardrails
             - Validation
             - Reliability

             Observability
             - Structured logs
             - Traces
             - Metrics

             Evaluation
             - Sample intents
             - Guardrail tests
             - Regression tests
             - Latency and cost

             Future Memory Layer
             - Session memory
             - Preference memory
             - Semantic retrieval
             - Consolidation
```

## 3. User Authentication and Onboarding

### Authentication approach

The initial application uses user-based authentication with JWT.

There is no mandatory two-role RBAC system. Administrative capabilities are outside the initial challenge scope.

### Signup

1. User submits registration information.
2. Backend validates the request.
3. Password is hashed using Argon2id.
4. User record is created.
5. Backend issues a JWT access token.

### Login

1. User submits credentials.
2. Backend verifies the password hash.
3. Backend issues an access token.
4. Client uses the token for subsequent authenticated requests.

### Profile onboarding

The user provides:

* City.
* Delivery address.
* Dietary preference: vegetarian (`veg`), non-vegetarian (`nonveg`), eggetarian (`eggetarian`), or Jain (`jain`).
* Allergens.
* Default budget.

The profile is stored in PostgreSQL.

### User isolation

Every cart and order belongs to an authenticated user.

The user identity must be derived from a verified authentication token, not from an arbitrary user ID supplied by the agent or client.

### Evaluator authentication

Required endpoint:

`POST /api/eval/token`

The endpoint accepts profile JSON, creates a fresh user and returns:

```
{
  "token": "..."
}
```

The returned token must work as a bearer token for the MCP endpoint.

### External AI / MCP Token Generator

Logged-in users can generate a personal MCP bearer token from the web UI to connect external MCP clients (Claude Desktop, Antigravity, Cursor, MCP Inspector):

* `POST /api/auth/mcp-token` — creates a signed bearer token scoped to the authenticated user.
* Token hashes/metadata are stored in `api_tokens` so tokens can be listed and revoked without storing plaintext.
* Raw token is shown once on creation alongside ready-to-copy MCP config snippets (Streamable HTTP URL + `Authorization: Bearer <token>`).
* Kept separate from `POST /api/eval/token` (which creates a fresh user for automated evaluation).

## 4. Genie Agent

The agent is responsible for:

* Natural-language understanding.
* Intent identification.
* Tool selection.
* Conversation context.
* Clarification questions.
* Interpreting tool results.
* Presenting restaurant and dish options.
* Order preview and confirmation workflow.

The initial implementation uses a straightforward Python tool-calling loop with Groq.

Avoid unnecessary multi-agent orchestration.

## 5. MCP Server

Technology: FastMCP.

Endpoint: `/mcp`

Transport: Streamable HTTP.

Initial tools:

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

Additional extension tools (keeping business logic strictly in backend services):

9. `get_recommendations` — deterministic guardrail-safe scorer (past orders, cart pairings, time-of-day, ETA, honest refusal reasons).
10. `update_cart_item` — update quantity of an existing cart item (`0` removes).
11. `remove_from_cart` — remove an item from the cart for swaps.

Responsibilities:

* Typed tool schemas.
* Bearer-token authentication.
* Request validation.
* User context resolution.
* Tool dispatch.
* Structured responses.
* Error handling.

MCP tools must call Commerce Backend operations rather than independently implementing business rules.

## 6. Commerce Backend

Technology: FastAPI + Pydantic.

Logical modules:

* Authentication.
* User/Profile.
* Restaurant.
* Menu.
* Cart.
* Order.
* Confirmation.
* Order Events.

The backend is the source of truth for business operations.

It enforces dietary restrictions, allergen constraints, budget checks, restaurant availability, user ownership and order confirmation.

## 7. Database Architecture

Primary database: PostgreSQL, running locally.

| Table                | Responsibility                            |
| :------------------- | :---------------------------------------- |
| users                | User identity and password hash           |
| user\_profiles       | City, address, diet, allergens and budget |
| api\_tokens          | Hashed MCP bearer tokens for external AI clients and revocation |
| restaurants          | Restaurant records                        |
| dishes               | Menu records                              |
| carts                | User-specific carts                       |
| cart\_items          | Cart contents                             |
| orders               | Order records                             |
| order\_items         | Order contents                            |
| order\_confirmations | Confirmation ID and expiry                |
| order\_events        | Order lifecycle events                    |

Use SQLAlchemy 2 and parameterized SQL for database access. Alembic manages migrations.

PostgreSQL JSONB can store flexible event payloads.

Every cart and order must be scoped to the authenticated user.

## 8. Supplied Datasets

### Restaurants

Files: `restaurants.json`, `restaurants.csv`

Approximately 120 restaurants across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.

Fields include restaurant ID, name, city, cuisine, description, coordinates, rating, opening hours, availability and price band.

Usage:

* Database seeding.
* Restaurant discovery.
* City and cuisine filtering.
* Availability checks.
* Rating and price filtering.
* Distance-based ETA calculation.

### Dishes

Files: `dishes.json`, `dishes.csv`

Approximately 3,000 dishes.

Fields include dish ID, restaurant ID, name, vegetarian classification, Jain suitability, spice level, allergens, price, preparation time and rating.

Usage:

* Menu seeding.
* Menu retrieval.
* Dietary filtering.
* Allergen validation.
* Price and preparation-time filtering.

### Intents

File: `intents.json`

Contains 40 sample natural-language requests with profiles, expected constraints, clarification requirements and expected outcomes.

Usage:

* Agent evaluation.
* Tool selection testing.
* Clarification testing.
* Guardrail testing.
* Regression testing.

At least 25 intents must be executed end to end.

### Dataset rules

* Preserve supplied IDs.
* Preserve restaurant-to-dish relationships.
* Validate data during ingestion.
* Treat restaurant descriptions as untrusted content.
* Seed reproducibly.
* Never allow closed restaurants to accept orders.

ETA:

`ETA = Preparation Time + Estimated Travel Time`

## 9. Ordering Workflow

```
User Request
     |
Restaurant Search
     |
Menu Exploration
     |
Add to Cart
     |
View Cart
     |
Preview Order
     |
Generate Confirmation ID
     |
Explicit User Confirmation
     |
Validate Confirmation ID
     |
Place Order
     |
Order Created
     |
Background Status Processing
     |
Track Order
```

Critical rules:

* Order placement requires a valid, unexpired confirmation ID.
* Confirmation must be associated with the correct user and cart state.
* Closed restaurants cannot accept orders.
* Backend validates dietary and allergen restrictions.
* Orders above ₹2,000 require additional confirmation.
* The agent cannot claim success before backend confirmation.

## 10. Asynchronous Event Processing

Order creation and order-status simulation are separate processes.

1. Backend validates the order.
2. Order and initial event are saved transactionally.
3. Background worker processes pending events.
4. Simulator advances the order lifecycle.
5. New status is persisted.
6. Tracking API exposes the current status.
7. Frontend receives updates through SSE.

Lifecycle:

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`

Independent read operations can run concurrently. Dependent operations must remain sequential.

## 11. Memory Management — Deferred

Advanced memory is not part of the initial mandatory implementation.

Future capabilities may include:

* Session memory.
* Contextual memory.
* Semantic memory.
* Cross-session memory.
* Memory extraction and classification.
* Retrieval and consolidation.
* Updating and deletion.

Cognee will be researched as a potential framework.

Transactional state remains separate:

* Cart and orders belong to Commerce Backend.
* User preferences belong to profile or memory storage.
* LLM context is not the source of transactional truth.

## 12. Observability

Initial capabilities:

* Structured JSON logs.
* OpenTelemetry traces.
* API latency and error metrics.
* MCP tool execution metrics.
* Database query performance.
* Agent execution traces.
* LLM token usage and estimated cost.

Never log passwords, JWTs, API keys or database credentials.

## 13. Evaluation

A custom Python evaluation runner executes at least 25 sample intents.

Metrics:

* Task success.
* Dietary violations.
* Allergen violations.
* Budget violations.
* Average tool calls.
* Latency.
* LLM usage and cost.

Include successful, ambiguous, negative, prompt-injection and invalid-confirmation scenarios.

Evaluation results must be documented in the README.

## 14. Implementation Order

1. Project setup.
2. Database schema and dataset ingestion.
3. Authentication and onboarding.
4. Commerce APIs.
5. MCP server.
6. Basic Genie Agent.
7. Cart and confirmation workflow.
8. Order lifecycle and background processing.
9. Observability.
10. Evaluation framework.
11. Integration and regression testing.

## 15. Architecture Principles

* Modular monolith first.
* PostgreSQL as transactional source of truth.
* MCP as an interface, not a business-logic layer.
* Backend-enforced guardrails.
* Authenticated user isolation.
* Explicit contracts.
* Observable asynchronous processing.
* Incremental implementation.
* Avoid unnecessary infrastructure.
