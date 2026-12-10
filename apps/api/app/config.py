"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed environment settings with safe prototype defaults."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql+psycopg://swasthsetu:swasthsetu_dev@localhost:5432/swasthsetu"
    app_env: Literal["development", "test", "production"] = "development"
    demo_mode: bool = False
    log_level: str = "INFO"

    jwt_secret: str = "CHANGE_ME_LOCAL_DEV_SECRET_AT_LEAST_32_CHARS"
    jwt_access_minutes: int = 15
    jwt_refresh_days: int = 7
    cookie_secure: bool = False
    simulated_otp: bool = True
    internal_job_secret: str = "CHANGE_ME_INTERNAL_JOB_SECRET"

    storage_mode: Literal["local", "supabase"] = "local"
    local_storage_dir: str = "./storage_local"

    asr_mode: Literal["mock", "cloudflare", "local"] = "mock"
    asr_model: str = "@cf/openai/whisper-large-v3-turbo"
    asr_gloss_enabled: bool = False
    cf_account_id: str = ""
    cf_api_token: str = ""
    local_asr_url: str = "http://localhost:8001"

    ml_triage_enabled: bool = False
    registry_mode: Literal["mock", "hpr_sandbox"] = "mock"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_from: str = "noreply@swasthsetu.local"

    turnstile_site_key: str = ""
    turnstile_secret_key: str = ""


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
