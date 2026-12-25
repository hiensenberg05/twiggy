from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
ENV_FILE = ROOT_DIR / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    APP_HOST: str = "127.0.0.1"
    APP_PORT: int = 8000

    DATABASE_URL: str
    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 24h for smoother dev/demo sessions

    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-120b"
    GROQ_FALLBACK_MODEL: str = "openai/gpt-oss-20b"

    CONFIRMATION_TTL_SECONDS: int = 300
    HIGH_VALUE_THRESHOLD_INR: int = 2000

    LANGFUSE_PUBLIC_KEY: str = ""
    LANGFUSE_SECRET_KEY: str = ""
    LANGFUSE_BASE_URL: str = "https://us.cloud.langfuse.com"
    LANGFUSE_HOST: str = "https://us.cloud.langfuse.com"

    SARVAM_API_KEY: str = ""
    SARVAM_TTS_MODEL: str = "bulbul:v3"
    SARVAM_TTS_SPEAKER: str = "shubh"
    SARVAM_STT_MODEL: str = "saarika:v2.5"

    # Cognee long-term conversational memory (feature-flagged, graceful fallback)
    COGNEE_ENABLED: bool = False
    COGNEE_LLM_PROVIDER: str = "custom"
    COGNEE_LLM_MODEL: str = "groq/openai/gpt-oss-20b"
    COGNEE_EMBEDDING_PROVIDER: str = "fastembed"
    COGNEE_EMBEDDING_MODEL: str = "BAAI/bge-small-en-v1.5"
    COGNEE_EMBEDDING_DIMENSIONS: int = 384
    COGNEE_RECALL_TIMEOUT_MS: int = 2000
    COGNEE_MAX_RECALL_TOKENS: int = 120
    COGNEE_MAX_RECALL_ITEMS: int = 5
    COGNEE_RESERVE_SLOT: bool = False  # Testing flag: reserve 1 of 5 slots for cognee.recall()
    COGNEE_LLM_EXTRACT_FALLBACK: bool = True  # Background openai/gpt-oss-20b fallback for nuanced feedback
    COGNEE_STORAGE_DIR: str = ""

    # Calibrated soft-memory weights (20-persona A/B eval: 45% -> 60% Hit@3, +15 pp, 0 violations)
    MEMORY_WEIGHT_DISH_LIKE: float = 14.0
    MEMORY_WEIGHT_DISH_DISLIKE: float = -18.0
    MEMORY_WEIGHT_RESTAURANT_LIKE: float = 10.0
    MEMORY_WEIGHT_RESTAURANT_DISLIKE: float = -14.0
    MEMORY_WEIGHT_CUISINE_LIKE: float = 12.0
    MEMORY_WEIGHT_CUISINE_DISLIKE: float = -16.0
    MEMORY_WEIGHT_ATTRIBUTE_LIKE: float = 12.0
    MEMORY_WEIGHT_ATTRIBUTE_DISLIKE: float = -16.0
    MEMORY_RECENCY_HALF_LIFE_DAYS: float = 30.0


settings = Settings()
