import html

from aiogram.types import Message
from bson import ObjectId

from app.api.sync import watch_publication
from app.bot import access, cards, dialogs, editing, publication
from app.bot.keyboards import admin_confirm_keyboard, game_keyboard, my_games_keyboard
from app.config import settings as config
from app.config.limits import limits
from app.db import mongo
from app.repositories import (
    chats as chat_store,
    games as game_store,
    participants as participant_store,
    settings as settings_store,
    users as user_store,
)
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.services.game_registration import REGISTRATION_OPEN, REGISTRATION_CLOSED
from app.repositories.games import ActiveGameLimit, active_game_slot
from app.services import rich_message
from app.services.club_permissions import can_manage_club_games
from app.services.permissions import is_super_admin
from app.utils.dates import now_tz, parse_date_time


async def _get_personal_location(user_repo: user_store.UserRepository, user_id: ObjectId) -> dict | None:
    try:
        return await user_repo.get_default_location(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


async def my_games_cmd(message: Message) -> None:
    if not message.from_user:
        return
    tg_id = message.from_user.id
    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=(not access.is_group_chat(message)))
    club_ids = await access.get_manageable_club_ids(db, db_user)
    games = await game_store.GameRepository(db).list_active_by_manager(db_user["_id"], club_ids=club_ids)
    if not games:
        text = f"У тебя пока нет активных игр.\n\nСоздать новую: <code>/new_game {editing.example_start()}</code>"
        if access.is_group_chat(message):
            await dialogs.delete_message_safely(message)
            sent = await dialogs.send_private_message(message.bot, tg_id, text, parse_mode="HTML")
            if not sent:
                await dialogs.temporary_reply(message, "❌ Напиши боту /start в личке, чтобы увидеть список игр.")
        else:
            await message.answer(text, parse_mode="HTML")
        return

    kb = my_games_keyboard(games, config.get_settings().default_timezone)
    text = "⚽ <b>Твои активные игры</b>\n\nВыбери игру для управления:"
    if access.is_group_chat(message):
        await dialogs.delete_message_safely(message)
        sent = await dialogs.send_private_message(message.bot, tg_id, text, reply_markup=kb, parse_mode="HTML")
        if not sent:
            await dialogs.temporary_reply(message, "❌ Напиши боту /start в личке, чтобы открыть список игр.")
    else:
        await message.answer(text, reply_markup=kb, parse_mode="HTML")


async def new_game(message: Message) -> None:
    if not message.from_user:
        return
    parts = (message.text or "").split()
    if len(parts) == 3:
        _, date_raw, time_raw = parts
        try:
            start_at = parse_date_time(date_raw, time_raw, config.get_settings().default_timezone)
        except Exception:
            await message.reply(f"❌ Не смог разобрать дату и время. Пример:\n<code>/new_game {editing.example_start()}</code>", parse_mode="HTML")
            return
        game_kwargs = {
            "title": "Футбол",
            "start_at": start_at,
            "team_format": False,
        }
    elif len(parts) == 8:
        _, date_raw, time_raw, teams_raw, players_raw, price_raw, duration_minutes, friends_open_after_hours = parts
        try:
            teams_count = editing.game_number(teams_raw, "edit_teams")
            players_per_team = editing.game_number(players_raw, "edit_players")
            if not limits.min_players <= teams_count * players_per_team <= limits.max_players:
                await message.reply(f"❌ Лимит игроков должен быть от {limits.min_players} до {limits.max_players}.")
                return
            price = int(price_raw)
            if not 0 <= price < 2**63:
                raise ValueError
            start_at = parse_date_time(date_raw, time_raw, config.get_settings().default_timezone)
            duration_minutes = editing.game_number(duration_minutes, "edit_duration")
            friends_open_after_hours = editing.game_number(friends_open_after_hours, "edit_friends_hours")
        except Exception:
            await message.reply(
                f"❌ Проверь дату и время, число команд ({limits.min_teams}–{limits.max_teams}), "
                f"игроков в команде ({limits.min_players_per_team}–{limits.max_players_per_team}), "
                f"цену (от 0), длительность ({limits.min_duration_minutes}–{limits.max_duration_minutes} минут) "
                f"и таймер друзей ({limits.min_friends_hours}–{limits.max_friends_hours} часов)."
            )
            return
        game_kwargs = {
            "title": "Футбол",
            "start_at": start_at,
            "teams_count": teams_count,
            "players_per_team": players_per_team,
            "price": price,
            "duration_minutes": duration_minutes,
            "friends_open_after_hours": friends_open_after_hours,
        }
    else:
        await message.reply(
            "Формат команды:\n"
            f"<code>/new_game {editing.example_start()}</code>\n\n"
            "Или с расширенными параметрами:\n"
            f"<code>/new_game {editing.example_start()} 3 5 200 90 6</code>",
            parse_mode="HTML",
        )
        return

    if game_kwargs["start_at"] < now_tz(config.get_settings().default_timezone):
        await message.reply("❌ Нельзя создать игру в прошлом.")
        return

    db = mongo.get_db()
    is_group = access.is_group_chat(message)
    tg_id = message.from_user.id
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=(not is_group))
    user_oid = db_user["_id"]
    super_admin = is_super_admin(db_user)

    user_repo = user_store.UserRepository(db)
    game_repo = game_store.GameRepository(db)
    chat_repo = chat_store.ChatRepository(db)
    settings_repo = settings_store.SettingsRepository(db)

    chat_id = message.chat.id if is_group else None
    club_id = None
    club_doc = None
    if is_group:
        try:
            existing_chat = await chat_repo.get_by_chat_id(message.chat.id)
        except Exception:
            existing_chat = None
        if isinstance(existing_chat, dict) and existing_chat.get("club_id") is not None:
            club_oid = access.to_object_id(existing_chat.get("club_id"))
            if club_oid is not None:
                try:
                    loaded_club = await ClubRepository(db).get_by_id(club_oid)
                except Exception:
                    loaded_club = None
                if isinstance(loaded_club, dict) and bool(loaded_club.get("is_active", True)):
                    membership = await ClubMembershipRepository(db).get(club_oid, user_oid)
                    if not can_manage_club_games(membership, is_super_admin=super_admin):
                        await message.reply(
                            "❌ Создавать игры клуба могут только владелец или менеджер клуба."
                        )
                        return
                    club_id = club_oid
                    club_doc = loaded_club

    if "location" not in game_kwargs or not game_kwargs["location"]:
        club_loc = club_doc.get("default_location") if isinstance(club_doc, dict) else None
        if club_loc is not None:
            game_kwargs["location"] = club_loc
        else:
            personal_loc = await _get_personal_location(user_repo, user_oid)
            game_kwargs["location"] = (
                personal_loc if personal_loc is not None else await settings_repo.get_default_location()
            )

    game_kwargs["created_by"] = user_oid
    if club_id is not None:
        game_kwargs["club_id"] = club_id

    limit = None if super_admin else config.get_settings().max_active_games_per_user
    try:
        async with active_game_slot(game_repo, user_oid, limit):
            game = await game_repo.create_game(chat_id=chat_id, **game_kwargs)
    except ActiveGameLimit as exc:
        await message.reply(f"❌ {exc}. Завершите или отмените одну из текущих игр.")
        return
    game_id = str(game["_id"])
    sync_if_changed = watch_publication(game_id, message.bot, db)

    link_preview = cards.get_game_link_preview_options(game)
    markup = game_keyboard(game_id, False, game.get("status"), game=game, private=not is_group)

    if is_group:
        await chat_repo.upsert_chat(
            message.chat.id,
            message.chat.title or "Группа",
            message.chat.type,
            added_by=user_oid,
        )
        await chat_repo.add_member(message.chat.id, user_oid)
        sent = await rich_message.send_game_message(
            message.bot,
            message.chat.id,
            game,
            [],
            reply_markup=markup,
            link_preview_options=link_preview,
            message=message,
            photo=await cards.group_photo(db, game, []),
        )
        await game_repo.set_message_id(game_id, sent.message_id)
        await game_repo.add_linked_message(
            game_id,
            message.chat.id,
            sent.message_id,
            message.chat.title or "Группа",
            photo=bool(getattr(sent, "photo", None)),
        )
        sync_if_changed()
        await dialogs.delete_message_safely(message)
        if club_id is not None:
            cards.safe_trigger_dm_broadcast(game_id, bot=message.bot)
    else:
        sent = await rich_message.send_game_message(
            message.bot,
            tg_id,
            game,
            [],
            reply_markup=markup,
            link_preview_options=link_preview,
            message=message,
        )
        if sent and hasattr(sent, "message_id"):
            res = game_repo.add_linked_message(
                game_id,
                tg_id,
                sent.message_id,
                "Личные сообщения",
            )
            if hasattr(res, "__await__"):
                await res
            sync_if_changed()
        await publication.render_broadcast_menu(message.bot, tg_id, game_id, user=db_user)


async def current_game(message: Message) -> None:
    game = await access.get_active_game_or_reply(message)
    if not game:
        return
    await cards.update_game_message(message.bot, game)
    await message.reply("✅ Сообщение игры обновлено.")


async def game_settings(message: Message) -> None:
    if not message.from_user:
        return
    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=(not access.is_group_chat(message)))
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message, db_user=db_user)
    await dialogs.delete_message_safely(message)
    if not game:
        await dialogs.temporary_reply(message, "Активной игры нет.")
        return
    tg_id = message.from_user.id
    sent = await dialogs.send_private_admin_menu(message.bot, tg_id, game, user=db_user)
    if not sent:
        dialogs.PENDING_PRIVATE_ACTIONS[tg_id] = {
            "type": "open_admin_menu",
            "game_id": str(game["_id"]),
        }
        await dialogs.temporary_reply(message, "❌ Напиши боту /start в личке, чтобы я мог открыть управление.")


async def open_friends(message: Message) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await game_repo.open_friends(str(game["_id"])):
        await message.reply("❌ Открыть добавление друзей можно только при открытой записи.")
        return
    game = await game_repo.get(str(game["_id"]))
    await cards.update_game_message(message.bot, game)
    await message.reply("👥 Добавление друзей открыто.")


async def close_friends(message: Message) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await game_repo.close_friends(str(game["_id"])):
        await message.reply("❌ После начала игры менять запись друзей нельзя.")
        return
    game = await game_repo.get(str(game["_id"]))
    await cards.update_game_message(message.bot, game)
    await message.reply("👥 Добавление друзей закрыто.")


async def close_registration(message: Message) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if game.get("status") not in REGISTRATION_OPEN:
        await message.reply("❌ Запись уже недоступна.")
        return
    await dialogs.delete_message_safely(message)
    await message.answer(
        "Подтвердить закрытие записи? Ее можно будет открыть обратно.",
        reply_markup=admin_confirm_keyboard(str(game["_id"]), "close_registration"),
    )


async def reopen_registration(game_repo: game_store.GameRepository, game: dict) -> bool:
    if game.get("status") not in REGISTRATION_CLOSED:
        return False
    game_id = str(game["_id"])
    count = await participant_store.ParticipantRepository(game_repo.db).count_confirmed(game_id)
    return await game_repo.open_registration(game_id, confirmed_count=count)


async def open_registration(message: Message) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await reopen_registration(game_repo, game):
        await message.reply("❌ Открыть можно только ранее закрытую запись до начала игры.")
        return
    game = await game_repo.get(str(game["_id"]))
    await cards.update_game_message(message.bot, game)
    await dialogs.delete_message_safely(message)
    await dialogs.temporary_reply(message, "🔓 Запись открыта.")


COLLECTION_CANCEL_WARNING = "Нельзя отменить матч во время сбора оплат. Проверьте расчёты и закройте сбор."


def cancel_prompt(game: dict) -> str:
    title = html.escape(game.get("title") or "Футбол")
    when = cards.format_inline_start_at(game.get("start_at"))
    return f"Отменить игру «{title}» {when}? Действие необратимо."


async def cancel_game(message: Message) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await access.find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    await dialogs.delete_message_safely(message)
    if game.get("status") == "payment_collection":
        await message.answer(COLLECTION_CANCEL_WARNING)
        return
    await message.answer(
        cancel_prompt(game),
        reply_markup=admin_confirm_keyboard(str(game["_id"]), "cancel"),
    )
