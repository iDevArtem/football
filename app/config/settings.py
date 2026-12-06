from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    bot_token: str = ""
    bot_username: str = "mini_football_robot"
    mongo_url: str = "mongodb://localhost:27017"
    mongo_db_name: str = "football_bot"
    default_timezone: str = "Europe/Kyiv"
    admin_telegram_ids: str = ""
    webapp_url: str = "https://football.idev.wtf"
    jwt_secret: str = "change-me-secret-key-32-chars-minimum-length!"
    card_number: str = ""
    card_recipient: str = ""
    max_active_games_per_user: int = 5
    max_co_organizers_per_game: int = 5
    allow_insecure_defaults: bool = False
    cors_allow_localhost: bool = False

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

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
        return self.jwt_secret == "change-me-secret-key-32-chars-minimum-length!"

    @property
    def has_valid_jwt_secret(self) -> bool:
        secret = (self.jwt_secret or "").strip()
        return bool(secret) and not self.is_default_jwt_secret and len(secret) >= 32


@lru_cache
def get_settings() -> Settings:
    return Settings()
