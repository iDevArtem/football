from datetime import timezone
from pymongo import AsyncMongoClient, IndexModel
from app.db.runtime import WriterLease
from app.config.settings import get_settings
from app.footbolink import CALENDAR

_client: AsyncMongoClient | None = None
_db = None
transactions = False
_writer = None


async def supports_transactions(db):
    hello = await db.command("hello")
    return bool(hello.get("logicalSessionTimeoutMinutes") is not None and (
        hello.get("setName") and hello.get("maxWireVersion", 0) >= 7
        or hello.get("msg") == "isdbgrid" and hello.get("maxWireVersion", 0) >= 8
    ))


async def init_mongo():
    global _client, _db, transactions, _writer
    settings = get_settings()
    client = AsyncMongoClient(
        settings.mongo_url,
        serverSelectionTimeoutMS=5000,
        connectTimeoutMS=5000,
        tz_aware=True,
        tzinfo=timezone.utc,
    )
    try:
        try:
            default_db = client.get_default_database()
            if default_db is not None and default_db.name not in ("admin", "local", "config"):
                db = default_db
            else:
                db = client[settings.mongo_db_name]
        except Exception:
            db = client[settings.mongo_db_name]
        transactions = await supports_transactions(db)
        reader = settings.footbo_role == "reader"
        if not reader:
            _writer = WriterLease(db)
            await _writer.start()
        await ensure_schema(db, reader=reader)
    except BaseException:
        if _writer is not None:
            await _writer.stop()
            _writer = None
        await client.close()
        raise
    _client = client
    _db = db
    return _db


def get_db():
    if _db is None:
        raise RuntimeError("MongoDB is not initialized")
    return _db


async def close_mongo() -> None:
    global _client, _db, _writer
    if _writer is not None:
        await _writer.stop()
        _writer = None
    if _client is not None:
        await _client.close()
    _client = None
    _db = None


INDEXES = [
    ("football_deliveries", [("state", 1), ("due", 1)], {}),
    ("football_deliveries", "erase_at", {"expireAfterSeconds": 0}),
    ("users", "username", {"unique": True, "partialFilterExpression": {"username": {"$type": "string"}}}),
    ("users", "email", {"unique": True, "partialFilterExpression": {"email": {"$type": "string"}}}),
    ("users", "google_id", {"unique": True, "partialFilterExpression": {"google_id": {"$type": "string"}}}),
    ("users", "telegram_id", {"unique": True, "partialFilterExpression": {"telegram_id": {"$type": "number"}}}),
    ("clubs", "slug", {"unique": True}),
    ("clubs", [("visibility", 1), ("is_active", 1), ("created_at", -1)], {}),
    ("clubs", "created_by", {}),
    ("club_memberships", [("club_id", 1), ("user_id", 1)], {"unique": True}),
    ("club_memberships", [("user_id", 1), ("status", 1)], {}),
    ("club_memberships", [("club_id", 1), ("status", 1)], {}),
    ("club_invites", "token", {"unique": True}),
    ("club_invites", [("club_id", 1), ("is_active", 1)], {}),
    ("auth_tokens", "token_hash", {"unique": True}),
    ("auth_tokens", "expires_at", {"expireAfterSeconds": 0}),
    ("auth_tokens", [("user_id", 1), ("type", 1)], {}),
    ("chats", "chat_id", {"unique": True}),
    ("chats", "club_id", {}),
    ("chats", "member_user_ids", {}),
    ("chats", "added_by", {}),
    ("games", [("club_id", 1), ("status", 1), ("start_at", 1)], {}),
    ("games", [("messages.chat_id", 1), ("status", 1)], {}),
    ("games", "start_at", {}),
    ("games", [("status", 1), ("start_at", 1)], {}),
    ("games", [("status", 1), ("friends_allowed", 1), ("friends_allowed_after", 1)], {}),
    ("games", [("created_by", 1), ("status", 1)], {}),
    ("games", [("co_organizers", 1), ("status", 1)], {}),
    ("games", [("is_public", 1), ("status", 1), ("start_at", -1)], {}),
    ("games", [("is_public", 1), ("status", 1), ("start_at", 1), ("_id", 1)], {}),
    ("games", "inline_messages.inline_message_id", {}),
    ("games", "source_key", {"unique": True, "partialFilterExpression": {"source_key": {"$type": "string"}}}),
    ("venues", "creation", {"unique": True}),
    ("venues", [("venue.published", 1), ("venue.city", 1)], {}),
    ("venues", "venue.managers", {}),
    ("venues", [(f"{CALENDAR.channel}.published", 1), ("venue.city", 1)], {}),
    ("venues", f"{CALENDAR.channel}.managers", {}),
    ("finance_spaces", [("product", 1), ("area", 1), ("owner", 1)], {"unique": True}),
    ("finance_spaces", [("product", 1), ("area", 1), ("sources", 1)], {"unique": True, "partialFilterExpression": {"sources.0": {"$exists": True}}}),
    ("football_training", "due", {}),
    ("football_training", "rents", {"unique": True, "partialFilterExpression": {"rents.0": {"$exists": True}}}),
    ("club_teams", "club", {}),
    ("club_series", "club", {}),
    ("club_seasons", "club", {}),
    ("field_messages", [("city", 1), ("at", -1), ("_id", -1)], {}),
    ("games", [("recruitment.city_key", 1), ("recruitment.at", -1), ("start_at", 1)],
     {"partialFilterExpression": {"recruitment.at": {"$exists": True}}}),
    ("games", [("recruitment.owner", 1), ("start_at", 1)], {"sparse": True}),
    ("users", "looking_for_game.key", {"unique": True, "sparse": True}),
    ("users", [("looking_for_game.city_key", 1), ("looking_for_game.at", -1), ("looking_for_game.expires", 1)],
     {"sparse": True}),
    ("contacts", [("recipient", 1), ("state", 1)], {}),
    ("contacts", [("sender", 1), ("state", 1)], {}),
    ("reports", "erase_at", {"expireAfterSeconds": 0}),
    ("users", "community.scope", {}),
    ("participants", [("game_id", 1), ("user_id", 1)], {"unique": True, "partialFilterExpression": {"type": "player", "user_id": {"$type": "objectId"}}}),
    ("participants", [("game_id", 1), ("position", 1)], {}),
    ("participants", [("game_id", 1), ("added_by_user_id", 1), ("type", 1)], {}),
    ("participants", [("user_id", 1), ("type", 1), ("status", 1)], {}),
    ("payments", [("game_id", 1), ("participant_id", 1)], {"unique": True}),
    ("media", [("owner_user_id", 1), ("created_at", -1)], {}),
]


async def create_indexes(db):
    for name, keys, options in INDEXES:
        await getattr(db, name).create_index(keys, **options)


async def ensure_schema(db, *, reader=False):
    """Only additive bootstrap. Verify existing definitions before creating anything."""
    marker = await db.footbo_runtime.find_one({"_id": "schema"})
    if marker and marker.get("version") != 1:
        raise RuntimeError("Unknown Footbolink schema version")
    names = await db.list_collection_names()
    catalog = {name: await db[name].index_information()
               for name in {row[0] for row in INDEXES} if name in names}
    missing = []
    for name, keys, options in INDEXES:
        spec = IndexModel(keys, **options).document
        index = catalog.get(name, {}).get(spec["name"])
        if not index:
            missing.append((name, keys, options))
            continue
        attrs = ("unique", "partialFilterExpression", "expireAfterSeconds", "sparse", "collation", "hidden")
        if (index["key"] != list(spec["key"].items())
                or any(index.get(k) != options.get(k) for k in attrs)):
            raise RuntimeError(f"Incompatible index on {name}: {spec['name']}")
    extra = {"settings", "football_votes"} - set(names)
    if reader:
        if missing or extra:
            raise RuntimeError("Incomplete schema. Start the Footbolink writer first.")
        return
    for name in sorted(extra):
        await db.create_collection(name)
    for name, keys, options in missing:
        await db[name].create_index(keys, **options)
    await ensure_schema(db, reader=True)
    await db.footbo_runtime.update_one(
        {"_id": "schema"}, {"$setOnInsert": {"version": 1}}, upsert=True
    )
