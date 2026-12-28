import html
from datetime import timedelta

from aiogram.fsm.context import FSMContext
from aiogram.types import Message

from app.bot import access, cards, dialogs
from app.bot.dialogs import AdminEditState, AdminMenu
from app.bot.keyboards import admin_cancel_edit_keyboard
from app.config import settings as config
from app.config.limits import limits
from app.db import mongo
from app.repositories import games as game_store, settings as settings_store, users as user_store
from app.repositories.games import EDITABLE_REGISTRATION_STATUSES
from app.services.permissions import is_super_admin
from app.utils.dates import now_tz, parse_date_time
from app.utils.location import parse_location_input


def example_start() -> str:
    tomorrow = now_tz(config.get_settings().default_timezone) + timedelta(days=1)
    return f"{tomorrow:%Y-%m-%d} 19:00"


def game_number(raw: str, field: str) -> int:
    # Те же границы, что у создания и редактирования матча в API.
    low, high = {
        "edit_teams": (limits.min_teams, limits.max_teams),
        "edit_players": (limits.min_players_per_team, limits.max_players_per_team),
        "edit_price": (limits.min_hourly_rate, limits.max_hourly_rate),
        "edit_duration": (limits.min_duration_minutes, limits.max_duration_minutes),
        "edit_friends_hours": (limits.min_friends_hours, limits.max_friends_hours),
    }[field]
    value = int(raw)
    if not low <= value <= high:
        raise ValueError
    return value


async def edit_date(message: Message) -> None:
    parts = message.text.split()
    if len(parts) != 3:
        await message.reply(f"Формат: <code>/edit_date {example_start()}</code>", parse_mode="HTML")
        return
    try:
        start_at = parse_date_time(parts[1], parts[2], config.get_settings().default_timezone)
    except Exception:
        await message.reply("❌ Не смог разобрать дату и время.")
        return
    if start_at < now_tz(config.get_settings().default_timezone):
        await message.reply("❌ Нельзя перенести игру в прошлое.")
        return
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await game_repo.update_start_at(str(game["_id"]), start_at):
        await message.reply("Перенос недоступен. Проверьте время и статус матча.")
        return
    game = await game_repo.get(str(game["_id"]))
    await cards.update_game_message(message.bot, game)
    await dialogs.delete_message_safely(message)
    await dialogs.temporary_reply(message, "✅ Дата и время игры изменены.")


async def edit_price(message: Message) -> None:
    parts = message.text.split()
    if len(parts) != 2:
        await message.reply("Формат: <code>/edit_price 600</code> (грн/час)", parse_mode="HTML")
        return
    try:
        hourly_rate = game_number(parts[1], "edit_price")
    except ValueError:
        await message.reply(f"❌ Введите цену за час от {limits.min_hourly_rate} до {limits.max_hourly_rate} грн.")
        return
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    await game_repo.update_hourly_rate(str(game["_id"]), hourly_rate)
    game = await game_repo.get(str(game["_id"]))
    await cards.update_game_message(message.bot, game)
    await dialogs.delete_message_safely(message)
    await dialogs.temporary_reply(message, f"✅ Цена за час изменена ({hourly_rate} грн/час).")


async def edit_format_value(message: Message, *, field: str) -> None:
    parts = message.text.split()
    if len(parts) != 2:
        cmd = "/edit_teams 3" if field == "teams" else "/edit_players 7"
        await message.reply(f"Формат: <code>{cmd}</code>", parse_mode="HTML")
        return
    try:
        value = game_number(parts[1], f"edit_{field}")
    except ValueError:
        await message.reply(
            f"❌ Укажите от {limits.min_teams} до {limits.max_teams} команд и "
            f"от {limits.min_players_per_team} до {limits.max_players_per_team} игроков в команде."
        )
        return
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if game.get("status") not in EDITABLE_REGISTRATION_STATUSES:
        await message.reply("❌ После начала игры менять формат нельзя.")
        return
    kwargs = {"teams_count": value} if field == "teams" else {"players_per_team": value}
    try:
        game = await game_repo.update_format(str(game["_id"]), **kwargs)
    except ValueError as exc:
        await message.reply(f"❌ {exc}")
        return
    await cards.update_game_message(message.bot, game)
    await dialogs.delete_message_safely(message)
    await dialogs.temporary_reply(message, "✅ Формат игры изменен, состав и резерв пересчитаны.")


async def edit_teams(message: Message) -> None:
    await edit_format_value(message, field="teams")


async def edit_players(message: Message) -> None:
    await edit_format_value(message, field="players")


async def admin_edit_value(message: Message, state: FSMContext) -> None:
    data = await state.get_data()
    game_id = data.get("game_id")
    edit_action = data.get("edit_action")
    admin_message_id = data.get("admin_message_id")
    raw = (message.text or "").strip()

    await dialogs.delete_message_safely(message)

    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id) if game_id else None
    if not game:
        await message.answer("Игра не найдена.")
        await state.clear()
        return
    if not await access.can_manage_match(db, db_user, game):
        await state.clear()
        return

    if game.get("status") in {"finished", "payment_collection", "cancelled", "closed"} or (
        edit_action in {"edit_teams", "edit_players"} and game.get("status") not in EDITABLE_REGISTRATION_STATUSES
    ):
        await state.clear()
        await message.answer("❌ Статус игры изменился. Редактирование недоступно.")
        return

    try:
        if edit_action == "edit_date":
            parts = raw.split()
            if len(parts) != 2:
                raise ValueError
            start_at = parse_date_time(parts[0], parts[1], config.get_settings().default_timezone)
            if start_at < now_tz(config.get_settings().default_timezone):
                past_msg = "❌ <b>Нельзя перенести игру в прошлое.</b>\n\nПопробуйте ещё раз:"
                await dialogs.update_prompt(message, admin_message_id, past_msg, admin_cancel_edit_keyboard(game_id))
                return
            if not await game_repo.update_start_at(game_id, start_at):
                await state.clear()
                await message.answer("Перенос недоступен. Проверьте время и статус матча.")
                return
            ok_text = "✅ Дата и время изменены."
        elif edit_action == "edit_price":
            hourly_rate = game_number(raw, edit_action)
            await game_repo.update_hourly_rate(game_id, hourly_rate)
            ok_text = f"✅ Цена за час изменена ({hourly_rate} грн/час)."
        elif edit_action == "edit_duration":
            duration = game_number(raw, edit_action)
            await game_repo.update_duration(game_id, duration)
            ok_text = "✅ Длительность игры изменена."
        elif edit_action == "edit_friends_hours":
            hours = game_number(raw, edit_action)
            await game_repo.update_friends_open_after_hours(game_id, hours)
            ok_text = "✅ Таймер открытия друзей изменен."
        elif edit_action == "edit_teams":
            teams = game_number(raw, edit_action)
            game = await game_repo.update_format(game_id, teams_count=teams)
            ok_text = "✅ Количество команд изменено."
        elif edit_action == "edit_players":
            players = game_number(raw, edit_action)
            game = await game_repo.update_format(game_id, players_per_team=players)
            ok_text = "✅ Количество игроков изменено."
        else:
            raise ValueError
    except Exception:
        hint = ""
        if edit_action in {"edit_teams", "edit_players"}:
            hint = f"\nВместимость игры — от {limits.min_players} до {limits.max_players} игроков."
        err_msg = f"❌ <b>Некорректное значение:</b> <code>{html.escape(raw)}</code>{hint}\n\nПопробуйте ещё раз:"
        await dialogs.update_prompt(message, admin_message_id, err_msg, admin_cancel_edit_keyboard(game_id))
        return

    await state.clear()
    game = await game_repo.get(game_id)
    await cards.update_game_message(message.bot, game)

    success_text = (
        f"⚙️ <b>Управление игрой</b>\n\n"
        f"{ok_text}\n\n"
        "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически."
    )
    markup = dialogs.admin_markup(game, await access.can_edit_organizers(db, db_user, game))
    await dialogs.update_prompt(message, admin_message_id, success_text, markup)


async def _apply_location_update(message: Message, state: FSMContext, loc: dict) -> None:
    data = await state.get_data()
    game_id = data.get("game_id")
    admin_message_id = data.get("admin_message_id")
    if not game_id:
        await state.clear()
        return

    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id)
    if not game or not await access.can_manage_match(db, db_user, game):
        await dialogs.delete_message_safely(message)
        await state.clear()
        return

    if game.get("status") in {"finished", "payment_collection", "cancelled", "closed"}:
        await state.clear()
        await message.answer("❌ Статус игры изменился. Редактирование недоступно.")
        return
    await game_repo.update_location(game_id, loc)
    await user_store.UserRepository(db).set_default_location(
        db_user["_id"],
        title=loc.get("title", ""),
        address=loc.get("address", ""),
        latitude=loc["latitude"],
        longitude=loc["longitude"],
    )
    if is_super_admin(db_user):
        await settings_store.SettingsRepository(db).set_default_location(
            title=loc.get("title", ""),
            address=loc.get("address", ""),
            latitude=loc["latitude"],
            longitude=loc["longitude"],
        )
    await dialogs.delete_message_safely(message)
    await state.clear()

    game = await game_repo.get(game_id)
    await cards.update_game_message(message.bot, game)
    title_str = html.escape(str(loc.get("title") or "Футбольное поле"))
    addr_str = f" ({html.escape(str(loc['address']))})" if loc.get("address") else ""
    success_text = (
        f"⚙️ <b>Управление игрой</b>\n\n"
        f"✅ Локация сохранена и установлена по умолчанию:\n"
        f"📍 <b>{title_str}</b>{addr_str}\n"
        f"Координаты: <code>{loc['latitude']}, {loc['longitude']}</code>\n\n"
        "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически."
    )
    markup = dialogs.admin_markup(game, await access.can_edit_organizers(db, db_user, game))
    await dialogs.update_prompt(message, admin_message_id, success_text, markup)


async def admin_edit_venue(message: Message, state: FSMContext) -> None:
    loc = {
        "title": message.venue.title or "Футбольное поле",
        "address": message.venue.address or "",
        "latitude": float(message.venue.location.latitude),
        "longitude": float(message.venue.location.longitude),
    }
    await _apply_location_update(message, state, loc)


async def admin_edit_location_pin(message: Message, state: FSMContext) -> None:
    loc = {
        "title": "Футбольное поле",
        "address": "",
        "latitude": float(message.location.latitude),
        "longitude": float(message.location.longitude),
    }
    await _apply_location_update(message, state, loc)


async def admin_edit_location_text(message: Message, state: FSMContext) -> None:
    loc = parse_location_input(message.text)
    if not loc:
        data = await state.get_data()
        game_id = data.get("game_id")
        db = mongo.get_db()
        db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
        game = await game_store.GameRepository(db).get(game_id) if game_id else None
        if not game or not await access.can_manage_match(db, db_user, game):
            await state.clear()
            return
        await message.answer(
            "❌ Не удалось разобрать координаты.\n\n"
            "Отправьте геопозицию через скрепку 📎 или введите:\n"
            "<code>Название, Адрес, широта, долгота</code>\n"
            "(или <code>широта, долгота</code>)",
            parse_mode="HTML",
        )
        return
    await _apply_location_update(message, state, loc)


async def begin_edit(menu: AdminMenu, action: str, state: FSMContext) -> None:
    callback = menu.callback
    uid = callback.from_user.id
    game_id = menu.game_id
    if action == "edit_location":
        prompt = (
            "📍 <b>Укажите место проведения матча</b>\n\n"
            "Вы можете:\n"
            "1️⃣ Отправить <b>геопозицию</b> со стадионом через скрепку 📎 ➔ <i>Геопозиция</i>\n"
            "2️⃣ Или ввести текстом:\n"
            "<code>Название, Адрес, широта, долгота</code>\n\n"
            "<i>Пример:</i>\n"
            "<code>Арена Чемпион, ул. Полевая 5, 50.4501, 30.5234</code>\n"
            "<i>Или просто координаты:</i>\n"
            "<code>50.4501, 30.5234</code>"
        )
    else:
        prompts = {
            "edit_date": f"📅 <b>Изменение даты и времени</b>\n\nВведите новую дату и время в формате:\n<code>{example_start()}</code>",
            "edit_price": "💰 <b>Изменение цены за час</b>\n\nВведите новую стоимость аренды поля (грн/час):\n<code>600</code>",
            "edit_teams": "👥 <b>Изменение команд</b>\n\nВведите количество команд:\n<code>3</code>",
            "edit_players": "🏃 <b>Изменение игроков</b>\n\nВведите количество игроков в команде:\n<code>6</code>",
            "edit_duration": "⏱ <b>Изменение длительности</b>\n\nВведите новую длительность игры в минутах (например, 90 или 120):",
            "edit_friends_hours": "👥 <b>Таймер друзей</b>\n\nВведите через сколько часов открывать друзей (например, 6):",
        }
        if action not in prompts:
            await callback.answer("Неизвестное действие", show_alert=True)
            return
        prompt = prompts[action]
    admin_msg_id = await menu.edit(prompt, admin_cancel_edit_keyboard(game_id))
    if admin_msg_id is False:
        return
    dialogs.clear_user_pending_inputs(uid)
    if state:
        if action == "edit_location":
            await state.set_state(AdminEditState.waiting_location)
            await state.update_data(game_id=game_id, admin_message_id=admin_msg_id)
        else:
            await state.set_state(AdminEditState.waiting_value)
            await state.update_data(game_id=game_id, edit_action=action, admin_message_id=admin_msg_id)
    await callback.answer()
