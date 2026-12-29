from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit

from pydantic import HttpUrl, NonNegativeInt, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _extract_origin(url: str) -> str | None:
    parts = urlsplit((url or "").strip())
    if parts.scheme in ("http", "https") and parts.netloc:
        return f"{parts.scheme}://{parts.netloc}"
    return None


class Settings(BaseSettings):
    bot_token: str = ""
    bot_username: str = "mini_football_robot"
    footbo_role: Literal["writer", "reader"] = "writer"
    mongo_url: str = "mongodb://localhost:27017"
    mongo_db_name: str = "football_bot"
    default_timezone: str = "Europe/Kyiv"
    admin_telegram_ids: str = ""
    webapp_url: str = "https://football.idev.wtf"
    public_api_url: str = ""
    coach_app_url: str = ""
    venue_app_url: str = ""

    @field_validator("coach_app_url", "venue_app_url", "public_api_url")
    @classmethod
    def workspace_url(cls, value: str) -> str:
        if not value.strip():
            return ""
        url = HttpUrl(value.strip())
        if url.scheme != "https" or any(x is not None for x in (
            url.username, url.password, url.query, url.fragment,
        )):
            raise ValueError("Укажите публичный HTTPS-адрес кабинета без учётных данных и параметров")
        return str(url)

    cors_origins: str = ""
    jwt_secret: str = "change-me-secret-key-32-chars-minimum-length!"
    google_client_id: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True
    card_number: str = ""
    card_recipient: str = ""
    live_enabled: bool = False
    live_game_ids: str = ""  # Comma-separated game IDs or an explicit * for all games.
    live_writes_enabled: bool = True
    max_active_games_per_user: NonNegativeInt = 5
    max_co_organizers_per_game: NonNegativeInt = 5
    max_friends_per_game: NonNegativeInt = 3
    allow_insecure_defaults: bool = False
    cors_allow_localhost: bool = False

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    @property
    def parsed_cors_origins(self) -> list[str]:
        origins: list[str] = []
        for raw in self.cors_origins.split(","):
            origin = _extract_origin(raw)
            if origin and origin not in origins:
                origins.append(origin)
        return origins

    @property
    def admin_ids(self) -> set[int]:
        result: set[int] = set()
        for raw in self.admin_telegram_ids.split(","):
            raw = raw.strip()
            if raw.isdigit():
                result.add(int(raw))
        return result

    @property
    def is_default_jwt_secret(self) -> bool:
        return self.jwt_secret.strip() in {
            type(self).model_fields["jwt_secret"].default,
            "generate-a-strong-random-secret-key-at-least-32-chars!",
        }

    @property
    def has_valid_jwt_secret(self) -> bool:
        secret = (self.jwt_secret or "").strip()
        return bool(secret) and not self.is_default_jwt_secret and len(secret) >= 32


@lru_cache
def get_settings() -> Settings:
    return Settings()
