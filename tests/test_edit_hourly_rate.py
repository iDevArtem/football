from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from bson import ObjectId

from app.bot.keyboards import payment_duration_keyboard
from app.repositories.games import GameRepository
from app.services.render import format_game_header


def _make_in_memory_db(initial_game: dict):
    store = {initial_game["_id"]: dict(initial_game)}
    db = MagicMock()

    async def fake_find_one(query, *args, **kwargs):
        if "_id" in query:
            return store.get(query["_id"])
        for doc in store.values():
            return doc
        return None

    async def fake_update_one(query, update, *args, **kwargs):
        doc = store[query["_id"]]
        if "$set" in update:
            doc.update(update["$set"])

    db.games.find_one = AsyncMock(side_effect=fake_find_one)
    db.games.update_one = AsyncMock(side_effect=fake_update_one)
    return db, store


@pytest.mark.asyncio
async def test_game_repository_update_hourly_rate_updates_hourly_rate_field():
    game_id = ObjectId("6724123456789abcdef01234")
    db, store = _make_in_memory_db({
        "_id": game_id,
        "title": "Футбол",
        "hourly_rate": 600,
        "price": 0,
    })

    repo = GameRepository(db)
    await repo.update_hourly_rate(str(game_id), 750)

    assert store[game_id]["hourly_rate"] == 750
    assert store[game_id]["price"] == 0


@pytest.mark.asyncio
async def test_admin_edit_price_updates_hourly_rate_card_and_payment_options():
    from app.bot.handlers import admin_edit_value

    game_id = ObjectId("6724123456789abcdef01234")
    db, store = _make_in_memory_db({
        "_id": game_id,
        "title": "Футбол",
        "status": "registration_open",
        "start_at": datetime(2026, 11, 27, 21, 15, tzinfo=timezone.utc),
        "max_players": 15,
        "duration_minutes": 120,
        "hourly_rate": 600,
        "price": 0,
        "friends_allowed": False,
    })

    message = MagicMock()
    message.from_user.id = 111
    message.chat.id = 111
    message.text = "750"
    message.delete = AsyncMock()
    message.bot = MagicMock()
    message.bot.edit_message_text = AsyncMock()
    message.answer = AsyncMock()

    state = AsyncMock()
    state.get_data = AsyncMock(return_value={
        "game_id": str(game_id),
        "edit_action": "edit_price",
        "admin_message_id": 4321,
    })
    state.clear = AsyncMock()

    with patch("app.bot.handlers.is_admin", return_value=True), \
         patch("app.bot.handlers.get_db", return_value=db), \
         patch("app.bot.handlers.update_game_message", new_callable=AsyncMock) as mock_update:
        await admin_edit_value(message, state)

    updated_game = store[game_id]
    assert updated_game["hourly_rate"] == 750
    assert updated_game["price"] == 0

    # Card header immediately displays the updated hourly rate
    header = format_game_header(updated_game, confirmed_count=7)
    assert "750 грн/час" in header
    assert "600 грн/час" not in header

    # Payment duration keyboard (1.5h / 2.0h) reflects the updated hourly rate
    kb = payment_duration_keyboard(str(game_id), updated_game["hourly_rate"])
    row0 = kb.inline_keyboard[0]
    assert "1.5 часа (1125 грн)" in row0[0].text
    assert "2.0 часа (1500 грн)" in row0[1].text

    mock_update.assert_awaited_once()


@pytest.mark.asyncio
async def test_edit_price_command_updates_hourly_rate():
    from app.bot.handlers import edit_price

    game_id = ObjectId("6724123456789abcdef01234")
    db, store = _make_in_memory_db({
        "_id": game_id,
        "title": "Футбол",
        "status": "registration_open",
        "hourly_rate": 600,
        "price": 0,
    })

    message = MagicMock()
    message.from_user.id = 111
    message.chat.id = -10012345
    message.text = "/edit_price 750"
    message.reply = AsyncMock()
    message.bot = MagicMock()

    with patch("app.bot.handlers.is_admin", return_value=True), \
         patch("app.bot.handlers.get_db", return_value=db), \
         patch("app.bot.handlers.update_game_message", new_callable=AsyncMock), \
         patch("app.bot.handlers.delete_message_safely", new_callable=AsyncMock), \
         patch("app.bot.handlers.temporary_reply", new_callable=AsyncMock) as mock_tmp_reply:
        await edit_price(message)

    assert store[game_id]["hourly_rate"] == 750
    assert store[game_id]["price"] == 0
    assert "750 грн/час" in mock_tmp_reply.call_args.args[1]


@pytest.mark.asyncio
async def test_edit_price_callback_prompt_explains_hourly_rate():
    from app.bot.handlers import admin_callback

    game_id = str(ObjectId("6724123456789abcdef01234"))
    callback = MagicMock()
    callback.from_user.id = 111
    callback.data = f"admin:{game_id}:edit_price"
    callback.message = MagicMock()
    callback.message.chat.id = 111
    callback.message.chat.type = "private"
    callback.message.message_id = 555
    callback.message.edit_text = AsyncMock()
    callback.answer = AsyncMock()
    callback.bot = MagicMock()

    state = AsyncMock()
    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value={
        "_id": ObjectId(game_id),
        "status": "registration_open",
        "hourly_rate": 600,
    })

    with patch("app.bot.handlers.is_admin", return_value=True), \
         patch("app.bot.handlers.get_db"), \
         patch("app.bot.handlers.GameRepository", return_value=game_repo):
        await admin_callback(callback, state)

    callback.message.edit_text.assert_awaited_once()
    prompt_text = callback.message.edit_text.call_args.args[0]
    assert "грн/час" in prompt_text
    assert "250" not in prompt_text


@pytest.mark.asyncio
async def test_execute_start_payments_uses_updated_hourly_rate():
    from app.bot.handlers import execute_start_payments

    game_id = ObjectId("6724123456789abcdef01234")
    db, store = _make_in_memory_db({
        "_id": game_id,
        "title": "Футбол",
        "status": "finished",
        "hourly_rate": 750,
        "price": 0,
    })

    participants = [
        {"_id": ObjectId(), "status": "confirmed"} for _ in range(10)
    ]
    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=participants)

    pay_repo = MagicMock()
    pay_repo.ensure_for_game = AsyncMock()

    settings_repo = MagicMock()
    settings_repo.set_default_payment_details = AsyncMock()

    bot = MagicMock()
    with patch("app.bot.handlers.get_db", return_value=db), \
         patch("app.bot.handlers.ParticipantRepository", return_value=part_repo), \
         patch("app.bot.handlers.PaymentRepository", return_value=pay_repo), \
         patch("app.bot.handlers.SettingsRepository", return_value=settings_repo), \
         patch("app.bot.handlers.update_game_message", new_callable=AsyncMock):
        await execute_start_payments(bot, str(game_id), 90, "4441 1111", "Иван")

    # 1.5h * 750 = 1125 total; ceil(1125 / 10) = 113 per player
    assert store[game_id]["total_cost"] == 1125
    assert store[game_id]["price"] == 113
    pay_repo.ensure_for_game.assert_awaited_once_with(str(game_id), 113)
