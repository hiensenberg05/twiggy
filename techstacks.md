# Twiggy Genie — Technology Stack and Configuration

## 1. Technology Philosophy

Use a Python backend, React frontend, Groq LLM and locally hosted database infrastructure.

Priorities:

* Reliability.
* Simplicity.
* Local development.
* Type validation.
* Reproducible testing.
* Incremental extensibility.

## 2. Backend

| Component       | Technology                       |
| :-------------- | :------------------------------- |
| Language        | Python                           |
| Framework       | FastAPI                          |
| Validation      | Pydantic v2                      |
| MCP             | FastMCP                          |
| Database        | PostgreSQL                       |
| Database access | SQLAlchemy 2 / parameterized SQL |
| Migrations      | Alembic                          |
| HTTP client     | HTTPX                            |
| Testing         | Pytest                           |

FastAPI handles authentication, onboarding, business logic and APIs.

FastMCP exposes authenticated commerce functionality.

Pydantic validates API payloads, MCP schemas and structured data.

## 3. LLM and Agent

**Provider:** Groq API.

Responsibilities:

* Natural-language understanding.
* Intent interpretation.
* Tool selection.
* Conversational responses.
* Clarification.
* Tool-result interpretation.

Initial orchestration: Python tool-calling loop.

Environment:

```
GROQ_API_KEY=
GROQ_MODEL=
```

The actual API key must remain in a local `.env` file. Never commit or expose it.

Keep the model name configurable.

## 4. Database

### PostgreSQL

Primary local database and transactional source of truth.

Stores:

* Users.
* User profiles.
* Restaurants.
* Dishes.
* Carts.
* Cart items.
* Orders.
* Order items.
* Confirmation records.
* Order events.
* API tokens (hashed MCP bearer tokens for external AI clients).

### SQL Access

Use SQLAlchemy 2 and parameterized SQL.

Use Alembic for schema migrations.

### JSONB

Use JSONB for flexible event payloads and auxiliary metadata where appropriate.

### Redis

Optional future supporting component for caching, temporary coordination and rate limiting.

Redis is not the source of truth for transactional data.

### Vector and Graph Storage

No separate vector or graph database is required initially.

pgvector and Cognee may be evaluated later for advanced memory functionality.

## 5. Authentication

Initial authentication approach:

* JWT access tokens.
* Argon2id password hashing.
* Backend token verification.
* Authenticated user identity.
* User-scoped database queries.

No mandatory ADMIN role or two-role RBAC system.

Public signup creates normal user accounts only.

Evaluator authentication must be supported through `POST /api/eval/token`.

User-facing external MCP access is supported through `POST /api/auth/mcp-token` (with listing/revocation backed by `api_tokens`).

## 6. Frontend

| Component         | Technology         |
| :---------------- | :----------------- |
| Framework         | React              |
| Build tool        | Vite               |
| Language          | TypeScript         |
| Styling           | Tailwind CSS       |
| API communication | HTTP               |
| Live updates      | Server-Sent Events |

Features:

* Signup/login.
* Profile onboarding.
* Conversational interface.
* Tool activity.
* Cart preview.
* Order confirmation.
* Order tracking.
* External AI / MCP token generator (copy-once bearer token, revoke/regenerate, pre-filled config snippets for Claude Desktop, Antigravity, Cursor and generic Streamable HTTP clients).

Server-side credentials must never be exposed in frontend code.

## 7. Asynchronous Processing

Initial technologies:

* Python asyncio.
* Python background worker.
* PostgreSQL-backed events.
* SSE.

No Kafka, RabbitMQ or distributed queue initially.

## 8. Observability

* Structured JSON logging.
* OpenTelemetry.
* Application metrics.
* Optional Prometheus and Grafana.

Monitor API latency, MCP execution, database performance, agent execution, errors, retries and LLM cost.

## 9. Evaluation and Testing

| Purpose          | Technology           |
| :--------------- | :------------------- |
| Unit tests       | Pytest               |
| API tests        | HTTPX + Pytest       |
| Validation       | Pydantic             |
| Agent evaluation | Custom Python runner |
| Regression       | Pytest               |

Use supplied intents for repeatable evaluation.

## 10. Local Development

Docker Compose will manage local infrastructure.

Initial services:

* PostgreSQL.
* Backend.
* MCP endpoint.
* Background worker.

Redis can be added when justified.

Frontend runs through Vite.

## 11. Environment Configuration

Example `.env.example`:

```
APP_ENV=development
APP_HOST=127.0.0.1
APP_PORT=8000

GROQ_API_KEY=
GROQ_MODEL=

DATABASE_URL=postgresql+psycopg://user:password@localhost:5432/twiggy_genie

REDIS_URL=redis://localhost:6379/0

JWT_SECRET_KEY=
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=60
```

Use separate configurations for development, testing and production.

Never commit `.env`.

## 12. Suggested Repository Layout

```
twiggy-genie/
├── README.md
├── architecture.md
├── techstacks.md
├── harness.md
├── DATASET.md
│
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── auth/
│   │   ├── agent/
│   │   ├── mcp/
│   │   ├── services/
│   │   ├── database/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── events/
│   │   └── main.py
│   └── tests/
│
├── frontend/
├── data/
├── evaluations/
├── scripts/
├── docker-compose.yml
├── .env.example
└── .gitignore
```

## 13. Deferred Technologies

* Cognee.
* Dedicated vector database.
* Dedicated graph database.
* Kafka.
* RabbitMQ.
* Kubernetes.
* Distributed microservices.
* Complex multi-agent orchestration.
* Voice ordering.
* Group ordering.

## 14. Technology Selection Rules

1. Prefer local infrastructure.
2. Keep PostgreSQL as the transactional source of truth.
3. Use parameterized SQL.
4. Keep LLM configuration independent of agent logic.
5. Keep MCP separate from business logic.
6. Keep secrets outside version control.
7. Introduce infrastructure only when justified.
8. Prioritize reproducible local development.
