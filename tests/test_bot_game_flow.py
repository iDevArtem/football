"""Сценарии Telegram через фильтры aiogram и репозитории с базой в памяти."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from aiogram import Bot
from aiogram.dispatcher.event.bases import UNHANDLED
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.fsm.storage.base import StorageKey
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import CallbackQuery, Message

from app.bot import dialogs
from app.bot.collection import execute_start_payments
from app.bot.handlers import router
from app.bot.keyboards import admin_game_keyboard, game_keyboard
from app.bot.organizers import _organizers_menu
from app.config.settings import get_settings
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.repositories.users import UserRepository
from tests.test_canonical_games_and_access import FakeDB, InMemoryCollection


@pytest.fixture
def chat(monkeypatch):
    db = FakeDB()
    db.settings = InMemoryCollection()
    db.payments.aggregate = AsyncMock(side_effect=lambda pipeline: db.payments.find(pipeline[0]["$match"]))
    _, send = make_chat(monkeypatch, db)
    return db, send


def make_chat(monkeypatch, db):
    monkeypatch.setattr("app.db.mongo.get_db", lambda: db)
    monkeypatch.setattr("app.services.chat_access.list_accessible_chats", AsyncMock(return_value=[]))
    monkeypatch.setattr("app.services.activity_notifications.notify_roster_activity", AsyncMock())
    monkeypatch.setattr("app.bot.cards.safe_trigger_sync", Mock())
    monkeypatch.setattr("app.bot.dialogs.temporary_reply", AsyncMock())
    for name in ("FRIEND_INPUTS", "FINISH_INPUTS", "DURATION_INPUTS", "CARD_INPUTS", "ROSTER_VERIFICATIONS"):
        monkeypatch.setattr(dialogs, f"PENDING_{name}", {})

    storage = MemoryStorage()
    client = Bot("12345:offline")
    client.session = AsyncMock(return_value=SimpleNamespace(message_id=42, chat=SimpleNamespace(id=101)))

    async def send(text, uid=101, *, group=False, button=False):
        cid = -1001 if group else uid
        user = {"id": uid, "first_name": f"Игрок {uid}", "is_bot": False}
        message = {
            "date": 1730000000, "message_id": 17, "from": user, "text": text,
            "chat": {"id": cid, "type": "supergroup" if group else "private", "title": "Матчи"},
        }
        if button:
            event = CallbackQuery.model_validate({
                "id": "1", "from": user, "chat_instance": "1", "message": message, "data": text,
            }, context={"bot": client})
        else:
            event = Message.model_validate(message, context={"bot": client})
        state = FSMContext(storage, StorageKey(bot_id=client.id, chat_id=cid, user_id=uid))
        client.session.reset_mock()
        result = await router.propagate_event(
            "callback_query" if button else "message", event, bot=client, state=state,
            raw_state=await state.get_state(),
        )
        assert result is not UNHANDLED
        methods = [call.args[1] for call in client.session.await_args_list]
        if button:
            answers = [m for m in methods if m.__api_method__ == "answerCallbackQuery"]
            assert len(answers) == 1
            return answers[0]
        return methods

    return client, send


@pytest.mark.asyncio
@pytest.mark.parametrize("params", ["2 2 100 0 6", "2 2 100 90 -1", "2 2 100 90 999999999999"])
async def test_new_game_rejects_invalid_timing(chat, params):
    db, send = chat
    await send(f"/new_game 2099-01-01 18:00 {params}")
    assert not db.games.docs


@pytest.mark.asyncio
async def test_disabling_friends_hides_only_add_and_blocks_stale_prompt(chat, monkeypatch):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    await send("/open_friends")
    gid = str(db.games.docs[0]["_id"])
    await send(f"game:{gid}:add_friend", 201, button=True)
    await send("Первый", 201)
    await send(f"game:{gid}:add_friend", 201, button=True)
    monkeypatch.setattr(get_settings(), "max_friends_per_game", 0)
    await send("Второй", 201)
    assert len(db.participants.docs) == 1
    kb = game_keyboard(gid, True, "registration_open", participants=db.participants.docs)
    actions = {b.callback_data for row in kb.inline_keyboard for b in row}
    assert f"game:{gid}:add_friend" not in actions
    assert f"game:{gid}:cancel_friend" in actions
    stale = await send(f"game:{gid}:add_friend", 201, button=True)
    assert stale.show_alert and "(0)" in stale.text


@pytest.mark.asyncio
async def test_format_capacity_applies_to_commands_and_inline_edits(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00 10 15 100 90 6")
    assert not db.games.docs
    await send("/new_game 2099-01-01 18:00 4 15 100 90 6")
    game = db.games.docs[0]
    assert game["max_players"] == 60
    await send("/edit_teams 5")
    assert game["teams_count"] == 4
    await send(f"admin:{game['_id']}:edit_teams", button=True)
    await send("5")
    assert game["max_players"] == 60 and game["teams_count"] == 4
    await send("3")
    assert game["max_players"] == 45


@pytest.mark.asyncio
async def test_transfer_checks_new_owners_active_games(chat, monkeypatch):
    monkeypatch.setenv("MAX_ACTIVE_GAMES_PER_USER", "1")
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    await send("/new_game 2099-01-02 18:00", 201)
    game, other = db.games.docs
    owner = game["created_by"]
    target = other["created_by"]
    await send(f"game:{game['_id']}:join", 201, button=True)
    reply = await send(f"oc:{game['_id']}:{target}", button=True)
    assert reply.show_alert and "лимит активных игр (1)" in reply.text
    assert game["created_by"] == owner


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ["pub_all", "repub_all", "pub:-1001", "repub:-1001"])
async def test_no_publication_if_game_cancelled_during_chat_lookup(chat, monkeypatch, action):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    if action.startswith("repub"):
        game["messages"].append({"chat_id": -1001, "message_id": 88})

    async def list_chats(*args):
        game["status"] = "cancelled"
        return [{"chat_id": -1001, "title": "Матчи"}]

    async def check_chat(*args):
        game["status"] = "cancelled"
        return True

    monkeypatch.setattr("app.services.chat_access.list_accessible_chats", list_chats)
    monkeypatch.setattr("app.services.chat_access.verify_user_can_publish_to_chat", check_chat)
    publish = AsyncMock()
    monkeypatch.setattr("app.services.rich_message.send_game_message", publish)
    reply = await send(f"admin:{game['_id']}:{action}", button=True)
    publish.assert_not_awaited()
    assert reply.show_alert


@pytest.mark.asyncio
async def test_republish_keeps_failed_card_and_skips_unlinked_groups(chat, monkeypatch):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    game["messages"] = [
        {"chat_id": -1001, "message_id": 11},
        {"chat_id": -1002, "message_id": 22},
    ]
    chats = [{"chat_id": cid, "title": str(cid)} for cid in (-1001, -1002, -1003)]
    monkeypatch.setattr("app.services.chat_access.list_accessible_chats", AsyncMock(return_value=chats))
    publish = AsyncMock(side_effect=[
        TelegramBadRequest(method=Mock(), message="temporary failure"),
        SimpleNamespace(message_id=33),
    ])
    monkeypatch.setattr("app.services.rich_message.send_game_message", publish)
    reply = await send(f"admin:{game['_id']}:repub_all", button=True)
    assert reply.show_alert and "1 из 2" in reply.text
    assert [call.args[1] for call in publish.await_args_list] == [-1001, -1002]
    assert {(m["chat_id"], m["message_id"]) for m in game["messages"]} == {(-1001, 11), (-1002, 33)}


@pytest.mark.asyncio
async def test_unpublish_rechecks_organizer_after_chat_lookup(chat, monkeypatch):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    game["messages"] = [{"chat_id": -1001, "message_id": 88}]

    async def transfer_during_lookup(*args):
        game["created_by"] = "a" * 24
        return True

    monkeypatch.setattr("app.services.chat_access.verify_user_can_publish_to_chat", transfer_during_lookup)
    reply = await send(f"admin:{game['_id']}:unpub:-1001", button=True)
    assert reply.show_alert
    assert game["messages"] == [{"chat_id": -1001, "message_id": 88}]


@pytest.mark.asyncio
async def test_admin_confirmation_answers_once_if_private_delivery_fails(chat, monkeypatch):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    monkeypatch.setattr("app.bot.dialogs.send_private_message", AsyncMock(return_value=None))
    reply = await send(f"admin:{db.games.docs[0]['_id']}:confirm_cancel", button=True, group=True)
    assert reply.show_alert and "/start" in reply.text


@pytest.mark.asyncio
async def test_broadcast_limit_applies_to_buttons_and_stale_callbacks(chat, monkeypatch):
    from app.bot.keyboards import broadcast_groups_keyboard
    from app.config.limits import limits

    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    gid = str(db.games.docs[0]["_id"])
    chats = [{"chat_id": -i, "title": str(i)} for i in range(1, limits.max_publish_chats + 2)]
    monkeypatch.setattr("app.services.chat_access.list_accessible_chats", AsyncMock(return_value=chats))
    keyboard = broadcast_groups_keyboard(gid, chats, set())
    assert not any(b.callback_data == f"admin:{gid}:pub_all" for row in keyboard.inline_keyboard for b in row)
    reply = await send(f"admin:{gid}:pub_all", button=True)
    assert reply.show_alert and str(limits.max_publish_chats) in reply.text


@pytest.mark.asyncio
@pytest.mark.parametrize("limit", [0, 1])
async def test_full_co_organizer_menu_and_transfer(chat, monkeypatch, limit):
    monkeypatch.setenv("MAX_CO_ORGANIZERS_PER_GAME", str(limit))
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    gid = str(game["_id"])
    for uid in (201, 202):
        await send(f"game:{gid}:join", uid, button=True)
    first, second = (p["user_id"] for p in db.participants.docs)
    if limit:
        await send(f"oa:{gid}:{first}", button=True)
    text, keyboard = await _organizers_menu(db, game)
    callbacks = [b.callback_data for row in keyboard.inline_keyboard for b in row]
    assert f"({limit}/{limit})" in text
    assert not any(data.startswith("oa:") for data in callbacks)
    assert f"admin:{gid}:transfer_menu" in callbacks
    if limit:
        assert f"or:{gid}:{first}" in callbacks
    stale = await send(f"oa:{gid}:{second}", button=True)
    assert stale.show_alert and f"Максимум {limit}" in stale.text
    await send(f"oc:{gid}:{second}", button=True)
    assert game["created_by"] == second
    assert game["co_organizers"] == ([first] if limit else [])


@pytest.mark.asyncio
async def test_registration_reopens_full_and_keeps_queue(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00 2 2 100 90 6", group=True)
    game = db.games.docs[0]
    gid = str(game["_id"])
    for uid in range(201, 207):
        await send(f"game:{gid}:join", uid, group=True, button=True)
    players = db.participants.docs
    await ParticipantRepository(db).move_to_reserve(gid, players[0]["_id"])
    await send(f"game:{gid}:join", 201, group=True, button=True)
    assert players[0]["manual_reserve"] and players[0]["status"] == "reserve"
    await send("/close_registration", group=True)
    await send(f"admin:{gid}:do_close_registration", group=True, button=True)
    assert game["status"] == "registration_closed"
    reply = await send(f"game:{gid}:decline", 202, group=True, button=True)
    assert reply.show_alert and players[1]["status"] == "confirmed"
    await send("/open_registration", group=True)
    assert game["status"] == "full"
    await send(f"game:{gid}:decline", 202, group=True, button=True)
    assert players[5]["status"] == "confirmed" and players[0]["status"] == "reserve"
    await send(f"game:{gid}:join", 202, group=True, button=True)
    assert players[1]["status"] == "reserve" and players[1]["position"] > players[5]["position"]
    await send(f"game:{gid}:decline", 202, group=True, button=True)
    await send(f"game:{gid}:decline", 203, group=True, button=True)
    assert game["status"] == "registration_open" and players[0]["status"] == "reserve"


@pytest.mark.asyncio
async def test_stale_controls_cannot_reopen_cancelled_game_or_edit_running_format(chat):
    db, send = chat
    await send("/new_game 2099-02-01 19:00")
    game = db.games.docs[0]
    admin = f"admin:{game['_id']}:"
    await send(admin + "edit_teams", button=True)
    await send(admin + "start_game", button=True)
    await send("4")
    await send("/edit_players 7")
    assert game["max_players"] == 15
    await send(admin + "do_cancel", button=True)
    reply = await send(admin + "do_open_registration", button=True)
    assert reply.show_alert and game["status"] == "cancelled"


@pytest.mark.asyncio
async def test_group_prompt_replaces_old_private_input(chat):
    db, send = chat
    await send("/new_game 2099-02-01 19:00")
    old = db.games.docs[0]
    await send(f"admin:{old['_id']}:edit_price", button=True)
    await send("/new_game 2099-02-02 19:00", group=True)
    await send("/finish_game", group=True)
    await send("700")
    assert old["hourly_rate"] == 600
    assert db.games.docs[1]["finish_note"] == "700"


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["closed", "cancelled", "payment_collection", "game_started"])
async def test_delayed_card_never_restarts_payments(chat, status):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    gid = str(game["_id"])
    await send(f"game:{gid}:join", 201, button=True)
    await send(f"admin:{gid}:do_finish_nocomment", button=True)
    await send("/payments")
    await send(f"admin:{gid}:pay_dur_menu", button=True)
    await send("90")
    game["status"] = status
    response = await send("0000 0000 0000 0000 Тест")
    assert game["status"] == status and not db.payments.docs
    assert any("оплат" in m.text for m in response if m.__api_method__ == "sendMessage")


def test_admin_keyboard_does_not_offer_blocked_actions():
    def actions(status):
        kb = admin_game_keyboard("gid", friends_allowed=False, status=status)
        return {b.callback_data for row in kb.inline_keyboard for b in row}
    assert "admin:gid:open_friends" not in actions("registration_closed")
    assert "admin:gid:edit_teams" not in actions("game_started")
    assert "admin:gid:edit_players" not in actions("game_started")
    assert "admin:gid:edit_date" not in actions("game_started")


@pytest.mark.asyncio
async def test_free_game_without_teams_archives_without_collection(chat):
    from app.services.render import format_game_roster

    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    assert not game["team_format"]
    admin = f"admin:{game['_id']}:"
    game.update(hourly_rate=0, kind="training")
    kb = dialogs.admin_markup(game, True)
    assert not any(b.callback_data == admin + "edit_teams" for row in kb.inline_keyboard for b in row)
    await send(admin + "do_finish_nocomment", button=True)
    kb = dialogs.admin_markup(game, True)
    assert kb.inline_keyboard[0][0].callback_data == admin + "confirm_archive"
    await send(admin + "do_archive", button=True)
    assert game["status"] == "closed" and not db.payments.docs
    assert "оплат" not in format_game_roster(game, [])



@pytest.mark.asyncio
async def test_old_payment_and_cancel_buttons_cannot_undo_collection(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    gid = str(game["_id"])
    prompts = await send("/cancel_game")
    assert any(game["title"] in m.text and "01.01" in m.text for m in prompts if m.__api_method__ == "sendMessage")
    await send("/open_friends")
    await send(f"game:{gid}:join", 201, button=True)
    await send(f"game:{gid}:add_friend", 201, button=True)
    await send("Друг", 201)
    player, friend = db.participants.docs
    game["status"] = "payment_collection"
    for person in (player, friend):
        await db.payments.insert_one({"game_id": game["_id"], "participant_id": person["_id"],
                                       "status": "paid", "amount": 65, "payment_method": "cash",
                                       "confirmed_by_admin": True})
    for button in (f"pay:{gid}:cash", f"pf:{friend['_id']}:c"):
        reply = await send(button, 201, button=True)
        assert reply.show_alert and "организатор" in reply.text
    assert all(p["status"] == "paid" and p["payment_method"] == "cash" for p in db.payments.docs)
    for action in ("confirm_cancel", "do_cancel"):
        reply = await send(f"admin:{gid}:{action}", button=True)
        assert reply.show_alert and "сбора" in reply.text
    assert game["status"] == "payment_collection"


@pytest.mark.asyncio
async def test_payment_selection_friend_toggles_and_close(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    gid = str(game["_id"])
    await send("/open_friends")
    await send(f"game:{gid}:join", 201, button=True)
    await send(f"game:{gid}:add_friend", 201, button=True)
    await send("Друг", 201)
    player, friend = db.participants.docs
    await ParticipantRepository(db).move_to_reserve(gid, friend["_id"])
    await send(f"admin:{gid}:do_finish_nocomment", button=True)
    await send("/payments")
    await send(f"vr:{gid}:{player['_id']}", button=True)
    assert (await send(f"admin:{gid}:pay_dur_menu", button=True)).show_alert
    await send(f"vr:{gid}:{friend['_id']}", button=True)
    await send(f"admin:{gid}:pay_dur_menu", button=True)
    await send("90")
    await send("ошибочный ввод")
    assert not db.payments.docs and game["status"] == "finished"
    await send("0000 0000 0000 0000 000 Тест")
    assert game["payment_details"]["card_number"] == "0000 0000 0000 0000 000"
    assert game["price"] == 900 and game["status"] == "payment_collection"
    skipped, playing = db.payments.docs
    assert skipped["status"] == "not_played" and skipped["amount"] == 0
    assert playing["participant_id"] == friend["_id"] and playing["amount"] == 900
    assert (await send(f"pay:{gid}:card", 201, button=True)).show_alert
    assert (await send(f"pf:{friend['_id']}:c", 202, button=True)).show_alert
    await send(f"pf:{friend['_id']}:c", 201, button=True)
    assert playing["payment_method"] == "card" and game["all_paid_notified"]
    await send(f"pf:{friend['_id']}:h", 201, button=True)
    assert playing["payment_method"] == "cash"
    await send(f"pf:{friend['_id']}:h", 201, button=True)
    assert playing["status"] == "pending" and not game["all_paid_notified"]
    await send(f"pf:{friend['_id']}:c", 201, button=True)
    await send(f"admin:{gid}:do_close_payments", button=True)
    assert (await send(f"pf:{friend['_id']}:h", 201, button=True)).show_alert
    assert game["status"] == "closed" and playing["payment_method"] == "card"


@pytest.mark.asyncio
@pytest.mark.parametrize("choice", ["card_keep", "card_edit"])
async def test_card_confirmation_requires_current_roster_and_duration(chat, choice):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    game = db.games.docs[0]
    gid = str(game["_id"])
    await UserRepository(db).set_default_payment_details(game["created_by"], "0000 0000 0000 0000", "Первый")
    await send(f"game:{gid}:join", 201, button=True)
    await send("/finish_game")
    await send("Счёт 3:2")
    await send(f"admin:{gid}:confirm_payments", button=True)
    await send(f"admin:{gid}:pay_dur_menu", button=True)
    await send("90")
    assert (await send(f"admin:{gid}:card_keep:120", button=True)).show_alert
    await ParticipantRepository(db).move_to_reserve(gid, db.participants.docs[0]["_id"])
    assert (await send(f"admin:{gid}:card_keep:90", button=True)).show_alert
    assert not db.payments.docs and game["status"] == "finished"
    await send("/payments")
    await send(f"vr:{gid}:{db.participants.docs[0]['_id']}", button=True)
    await send(f"admin:{gid}:pay_dur_menu", button=True)
    await send("75")
    await send(f"admin:{gid}:{choice}:75", button=True)
    if choice == "card_edit":
        await send("0000-0000-0000-0001 Второй")
    assert game["price"] == 750 and game["status"] == "payment_collection"
    assert game["payment_details"]["recipient"] == ("Второй" if choice == "card_edit" else "Первый")
    assert (await send(f"admin:{gid}:card_keep:75", button=True)).show_alert
    assert len(db.payments.docs) == 1


@pytest.mark.asyncio
async def test_start_payments_rejects_empty_or_fully_excluded_roster(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00")
    gid = str(db.games.docs[0]["_id"])
    await send(f"game:{gid}:join", 201, button=True)
    await send(f"admin:{gid}:do_finish_nocomment", button=True)
    player = db.participants.docs[0]
    for status, excluded in [("confirmed", {str(player["_id"])}), ("reserve", None), ("removed", None)]:
        player["status"] = status
        await execute_start_payments(None, gid, 90, "", "", excluded_participant_ids=excluded)
        assert db.games.docs[0]["status"] == "finished" and not db.payments.docs


@pytest.mark.asyncio
async def test_closing_friend_signup_keeps_cancellation_until_registration_closes(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00 2 2 100 90 6")
    gid = str(db.games.docs[0]["_id"])
    await send("/open_friends")
    await send(f"game:{gid}:add_friend", 201, group=True, button=True)
    await send("Друг", 201)
    for uid in range(201, 205):
        await send(f"game:{gid}:join", uid, group=True, button=True)
    friend, *players = db.participants.docs
    assert players[-1]["status"] == "reserve"
    methods = await send("/close_friends")
    card = next(m for m in methods if m.__api_method__ == "editMessageText")
    buttons = {b.callback_data for row in card.reply_markup.inline_keyboard for b in row}
    assert f"game:{gid}:cancel_friend" in buttons and f"game:{gid}:add_friend" not in buttons
    assert (await send(f"fc:{friend['_id']}", 202, button=True)).show_alert
    await send(f"game:{gid}:cancel_friend", 201, button=True)
    await send(f"fc:{friend['_id']}", 201, button=True)
    assert friend["status"] == "removed" and players[-1]["status"] == "confirmed"


@pytest.mark.asyncio
async def test_simultaneous_confirmations_cannot_overwrite_first_payment_amount(chat, monkeypatch):
    db, send = chat
    await send("/new_game 2099-02-01 19:00")
    game = db.games.docs[0]
    gid = str(game["_id"])
    await send(f"game:{gid}:join", 201, button=True)
    await send(f"admin:{gid}:do_finish_nocomment", button=True)
    ensure = PaymentRepository.ensure_for_game

    async def delayed_write(*args, **kwargs):
        await asyncio.sleep(0)
        await ensure(*args, **kwargs)

    monkeypatch.setattr(PaymentRepository, "ensure_for_game", delayed_write)
    await asyncio.gather(
        execute_start_payments(AsyncMock(), gid, 60, "", ""),
        execute_start_payments(AsyncMock(), gid, 90, "", ""),
    )
    assert game["status"] == "payment_collection"
    assert game["price"] == db.payments.docs[0]["amount"] == 600


@pytest.mark.asyncio
async def test_old_finish_buttons_route_live_operator_to_review(chat):
    db, send = chat
    await send("/new_game 2099-02-01 19:00")
    game = db.games.docs[0]
    game.update(status="game_started", live={"state": "running"})
    for action in ("finish_game", "do_finish_nocomment"):
        reply = await send(f"admin:{game['_id']}:{action}", button=True)
        assert reply.show_alert and "LIVE" in reply.text
    replies = await send("/finish_game")
    assert any("LIVE" in (getattr(m, "text", "") or "") for m in replies)
    assert game["status"] == "game_started" and not db.payments.docs


@pytest.mark.asyncio
async def test_new_card_requires_current_terms_and_explicit_reserve(chat):
    db, send = chat
    await send("/new_game 2099-01-01 18:00 2 2 100 90 6", group=True)
    game = db.games.docs[0]
    game.update(kind="practice", max_players=2)

    def button(label="✅ Буду"):
        kb = game_keyboard(str(game["_id"]), False, game=game, participants=db.participants.docs)
        row, = kb.inline_keyboard
        action, decline = row
        assert (action.text, decline.text) == (label, "❌ Не буду")
        assert decline.callback_data == f"game:{game['_id']}:decline"
        assert len(action.callback_data.encode()) <= 64
        return action.callback_data

    old = button()
    game["hourly_rate"] = 200
    assert (await send(old, 201, group=True, button=True)).show_alert
    assert not db.participants.docs
    current = button()
    for uid in (201, 202):
        await send(current, uid, group=True, button=True)
    assert (await send(current, 203, group=True, button=True)).show_alert
    assert len(db.participants.docs) == 2
    reserve = button("🟡 В резерв")
    assert ":reserve:" in reserve
    await send(reserve, 203, group=True, button=True)
    assert db.participants.docs[-1]["status"] == "reserve"
