"""Identity visible only to the account owner, independent of product roles and profiles."""


def account_details(user_doc: dict) -> dict:
    uid = str(user_doc["_id"]) if "_id" in user_doc else str(user_doc.get("id", ""))
    return {
        "id": uid,
        "username": user_doc.get("username"),
        "email": user_doc.get("email"),
        "email_verified": bool(user_doc.get("email_verified", False)),
        "is_verified": bool(
            user_doc.get("email_verified")
            or (user_doc.get("telegram_id") is not None)
            or user_doc.get("google_id")
        ),
        "telegram_id": user_doc.get("telegram_id"),
        "telegram_username": user_doc.get("telegram_username"),
        "providers": {
            "login": bool(user_doc.get("username") and user_doc.get("password_hash")),
            "password": bool(user_doc.get("password_hash")),
            "email": bool(user_doc.get("email")),
            "google": bool(user_doc.get("google_id")),
            "telegram": user_doc.get("telegram_id") is not None,
        },
    }
