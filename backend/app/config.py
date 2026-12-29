from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Static configuration from environment / backend/.env (see .env.example)."""

    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", extra="ignore")

    app_env: str = "development"
    vercel: bool = False  # Vercel sets VERCEL=1: no disk, no background work after a response
    data_dir: Path = BASE_DIR / "data"
    database_url: str = ""  # defaults to sqlite in data_dir
    chroma_dir: Path = Path("")  # defaults to data_dir/chroma

    llm_provider: str = "gemini"  # Google Gemini API; "ollama" remains available for a local model
    gemini_api_key: str = ""
    gemini_chat_model: str = "gemini-flash-lite-latest"  # gemini-flash-latest hung on 2026-12-21
    gemini_embed_model: str = "gemini-embedding-001"

    ollama_base_url: str = "http://localhost:11434"
    ollama_chat_model: str = "qwen2.5:3b"
    ollama_embed_model: str = "nomic-embed-text"

    # WhatsApp Agent Platform (Settings > Agents in WhatsApp): the agent's API key, and the secret the scheduled
    # poller sends. Environment only, never the database or the dashboard.
    whatsapp_agent_api_key: str = ""
    whatsapp_poll_secret: str = ""
    # Encrypts the Agent API Keys users connect from their WhatsApp page. Any long random string; changing it
    # makes every saved key unreadable, so users would have to connect again.
    agent_key_secret: str = ""

    # Password reset emails, sent over SMTP. Gmail: SMTP_USER is the address, SMTP_PASSWORD a Google app password.
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_password: str = ""
    # Where reset links point. Never taken from the request, so nobody can make them point elsewhere.
    frontend_url: str = "http://localhost:3001"

    max_upload_mb: int = 20
    # ~4 characters per token: 1200 chars ≈ 300 tokens, 200 chars ≈ 50 tokens overlap. Chosen by measurement on a
    # 20-page handbook: with section breadcrumbs, same top-3 hit rate as 600 tokens, more on-topic sources.
    chunk_size_chars: int = 1200
    chunk_overlap_chars: int = 200
    top_k: int = 6
    # Cosine distance (0 = identical). Chunks farther than this are ignored. Tune on real questions.
    max_distance: float = 0.75

    # Only pages served from this machine may call the API.
    cors_origin_regex: str = r"http://(localhost|127\.0\.0\.1)(:\d+)?"

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")

    def model_post_init(self, __context) -> None:
        self.llm_provider = self.llm_provider.strip().lower()
        if self.llm_provider not in ("ollama", "gemini"):
            raise ValueError("LLM_PROVIDER must be 'ollama' or 'gemini'")
        if not self.database_url:
            self.database_url = f"sqlite:///{self.data_dir / 'cortexai.db'}"
        if self.database_url.startswith(("postgres://", "postgresql://")):  # as Supabase gives it
            self.database_url = "postgresql+psycopg://" + self.database_url.split("://", 1)[1]
        if str(self.chroma_dir) in ("", "."):
            self.chroma_dir = self.data_dir / "chroma"


settings = Settings()
