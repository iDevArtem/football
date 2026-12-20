from pwdlib import PasswordHash

from app.config.limits import limits

_password_hasher = PasswordHash.recommended()
MIN_PASSWORD_LENGTH = limits.min_password_length


def validate_password_strength(password: str) -> None:
    """Validate that a plaintext password meets minimum strength requirements."""
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Password must be at least {MIN_PASSWORD_LENGTH} characters long")


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored Argon2 hash."""
    if not password or not password_hash:
        return False
    try:
        return bool(_password_hasher.verify(password, password_hash))
    except Exception:
        return False
