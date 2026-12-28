import os
import shutil
import pytest
from app.config.settings import get_settings

# Ensure testing environment variables are configured
os.environ.setdefault("BOT_TOKEN", "test_bot_token")
os.environ.setdefault("ADMIN_TELEGRAM_IDS", "999")


@pytest.fixture(scope="session")
def mongod_executable():
    exe = shutil.which("mongod")
    if not exe:
        if os.getenv("CI"):
            pytest.fail("CI requires mongod for isolated integration tests")
        pytest.skip("Install mongod for isolated integration tests")
    return exe


@pytest.fixture(autouse=True)
def reset_settings_cache():
    """Ensure get_settings cache is fresh if environment changes."""
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
