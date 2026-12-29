from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.methods import DeleteMessage, EditMessageText
from aiogram.types import InlineKeyboardMarkup, InlineQueryResultArticle, InputTextMessageContent
from bson import ObjectId

from app.bot.cards import (
    capture_inline_message_if_present, _update_single_inline_message, update_game_message,
)
from app.bot.handlers import handle_chosen_inline_result, handle_inline_query


def _make_user_doc(tg_id: int, oid: ObjectId | None = None, *, first_name: str | None = None, is_super_admin: bool = False) -> dict:
    return {
        "_id": oid or ObjectId(),
        "telegram_id": tg_id,
        "first_name": first_name or f"User{tg_id}",
        "display_name": first_name or f"User{tg_id}",
        "is_super_admin": is_super_admin,
        "is_active": True,
    }


def _make_user_repo_for_docs(*user_docs: dict) -> MagicMock:
    by_tg = {u["telegram_id"]: u for u in user_docs if u.get("telegram_id") is not None}
    by_oid = {u["_id"]: u for u in user_docs}

    async def _upsert(tg_user, **kwargs):
        return by_tg.get(int(tg_user.id)) or _make_user_doc(int(tg_user.id))

    async def _get_by_tg(tg_id):
        return by_tg.get(int(tg_id))

    async def _get_by_id(uid):
        oid = uid if isinstance(uid, ObjectId) else (ObjectId(uid) if ObjectId.is_valid(str(uid)) else None)
        return by_oid.get(oid)

    async def _list_by_ids(uids):
        res = []
        for uid in uids:
            oid = uid if isinstance(uid, ObjectId) else (ObjectId(uid) if ObjectId.is_valid(str(uid)) else None)
            if oid in by_oid:
                res.append(by_oid[oid])
        return res

    repo = MagicMock()
    repo.upsert_from_telegram = AsyncMock(side_effect=_upsert)
    repo.get_by_telegram_id = AsyncMock(side_effect=_get_by_tg)
    repo.get_by_id = AsyncMock(side_effect=_get_by_id)
    repo.list_by_ids = AsyncMock(side_effect=_list_by_ids)
    repo.get_default_location = AsyncMock(return_value=None)
    repo.get_default_payment_details = AsyncMock(return_value={"card_number": "", "recipient": ""})
    repo.set_default_payment_details = AsyncMock()
    repo.set_default_location = AsyncMock()
    return repo


def _sample_game(
    game_id: str | None = None,
    *,
    title: str = "Футбол 5х5",
    created_by: ObjectId | int | None = None,
    co_organizers: list | None = None,
    is_public: bool = False,
    status: str = "registration_open",
    messages: list[dict] | None = None,
    inline_messages: list[dict] | None = None,
) -> dict:
    return {
        "_id": ObjectId(game_id) if game_id else ObjectId(),
        "title": title,
        "start_at": datetime(2026, 12, 10, 17, 0, tzinfo=timezone.utc),
        "teams_count": 3,
        "players_per_team": 5,
        "max_players": 15,
        "hourly_rate": 600,
        "price": 0,
        "duration_minutes": 90,
        "status": status,
        "friends_allowed": False,
        "created_by": created_by if created_by is not None else ObjectId(),
        "co_organizers": co_organizers if co_organizers is not None else [],
        "is_public": is_public,
        "messages": messages if messages is not None else [],
        "inline_messages": inline_messages if inline_messages is not None else [],
    }


@pytest.mark.asyncio
async def test_update_game_message_updates_group_and_inline_and_prunes_dead_inline():
    game_id = str(ObjectId())
    game = _sample_game(
        game_id,
        messages=[{"chat_id": -1001, "message_id": 10}, {"chat_id": 1001, "message_id": 11}],
        inline_messages=[
            {"inline_message_id": "inl_ok", "shared_by": 1001},
            {"inline_message_id": "inl_dead", "shared_by": 1001},
        ],
    )

    bot = MagicMock()

    async def fake_edit_message_text(**kwargs):
        if kwargs.get("inline_message_id") == "inl_dead":
            raise TelegramBadRequest(
                EditMessageText(inline_message_id="inl_dead", text=kwargs.get("text", "")),
                "Bad Request: MESSAGE_ID_INVALID",
            )
        return True

    bot.edit_message_text = AsyncMock(side_effect=fake_edit_message_text)

    game_repo = MagicMock()
    game_repo.remove_linked_message = AsyncMock()
    game_repo.remove_inline_message = AsyncMock()

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[])

    chat_repo = MagicMock()

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.chats.ChatRepository", return_value=chat_repo),
    ):
        with patch("app.api.sync.GameRepository.get", new=AsyncMock(return_value=game)):
            await update_game_message(bot, game)

    assert bot.edit_message_text.call_count == 4
    for call in bot.edit_message_text.call_args_list:
        if call.kwargs.get("chat_id") == 1001:
            assert call.kwargs["reply_markup"].inline_keyboard[-1][0].text == "⚙️ Управление"
            continue
        assert "Состав · 0 из 15" in call.kwargs["text"]
        assert all("Управление" not in b.text for row in call.kwargs["reply_markup"].inline_keyboard for b in row)
    private, = [c for c in bot.edit_message_text.call_args_list if c.kwargs.get("chat_id") == 1001]
    assert private.kwargs["message_id"] == 11
    group_calls = [c for c in bot.edit_message_text.call_args_list if c.kwargs.get("chat_id") == -1001]
    inline_calls = [c for c in bot.edit_message_text.call_args_list if "inline_message_id" in c.kwargs]

    assert len(group_calls) == 1
    assert group_calls[0].kwargs["chat_id"] == -1001
    assert group_calls[0].kwargs["message_id"] == 10

    assert {c.kwargs["inline_message_id"] for c in inline_calls} == {"inl_ok", "inl_dead"}
    game_repo.remove_inline_message.assert_awaited_once_with(game_id, "inl_dead")
    game_repo.remove_linked_message.assert_not_awaited()


@pytest.mark.asyncio
async def test_update_game_message_with_only_inline_messages_does_not_return_early():
    game_id = str(ObjectId())
    game = _sample_game(
        game_id,
        messages=[],
        inline_messages=[{"inline_message_id": "inl_only", "shared_by": 1001}],
    )

    bot = MagicMock()
    bot.edit_message_text = AsyncMock(return_value=True)

    game_repo = MagicMock()
    game_repo.remove_inline_message = AsyncMock()

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[])

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.chats.ChatRepository", return_value=MagicMock()),
    ):
        with patch("app.api.sync.GameRepository.get", new=AsyncMock(return_value=game)):
            await update_game_message(bot, game)

    bot.edit_message_text.assert_awaited_once()
    assert bot.edit_message_text.call_args.kwargs["inline_message_id"] == "inl_only"
    assert isinstance(bot.edit_message_text.call_args.kwargs["reply_markup"], InlineKeyboardMarkup)


@pytest.mark.asyncio
async def test_update_single_inline_message_error_handling():
    game_id = str(ObjectId())
    game_repo = MagicMock()
    game_repo.remove_inline_message = AsyncMock()
    method = EditMessageText(inline_message_id="inl_1", text="hi")

    # 1. "message is not modified" -> ignored without pruning
    bot = MagicMock()
    bot.edit_message_text = AsyncMock(
        side_effect=TelegramBadRequest(method, "Bad Request: message is not modified")
    )
    await _update_single_inline_message(
        bot, game_repo, game_id, "inl_1", text="hi", reply_markup=None, link_preview_options=None
    )
    game_repo.remove_inline_message.assert_not_awaited()

    # 2. "inline message not found" -> pruned
    bot.edit_message_text = AsyncMock(
        side_effect=TelegramBadRequest(method, "Bad Request: inline message not found")
    )
    await _update_single_inline_message(
        bot, game_repo, game_id, "inl_1", text="hi", reply_markup=None, link_preview_options=None
    )
    game_repo.remove_inline_message.assert_awaited_once_with(game_id, "inl_1")

    # 3. "message to edit not found" -> pruned
    game_repo.remove_inline_message.reset_mock()
    bot.edit_message_text = AsyncMock(
        side_effect=TelegramBadRequest(method, "Bad Request: message to edit not found")
    )
    await _update_single_inline_message(
        bot, game_repo, game_id, "inl_2", text="hi", reply_markup=None, link_preview_options=None
    )
    game_repo.remove_inline_message.assert_awaited_once_with(game_id, "inl_2")

    # 4. TelegramForbiddenError -> pruned
    game_repo.remove_inline_message.reset_mock()
    bot.edit_message_text = AsyncMock(side_effect=TelegramForbiddenError(method, "Forbidden"))
    await _update_single_inline_message(
        bot, game_repo, game_id, "inl_3", text="hi", reply_markup=None, link_preview_options=None
    )
    game_repo.remove_inline_message.assert_awaited_once_with(game_id, "inl_3")

    # 5. TelegramRetryAfter -> logs warning, not pruned
    game_repo.remove_inline_message.reset_mock()
    bot.edit_message_text = AsyncMock(
        side_effect=TelegramRetryAfter(method, "Too Many Requests", retry_after=15)
    )
    await _update_single_inline_message(
        bot, game_repo, game_id, "inl_4", text="hi", reply_markup=None, link_preview_options=None
    )
    game_repo.remove_inline_message.assert_not_awaited()


@pytest.mark.asyncio
async def test_inline_query_by_game_id_authorizes_and_returns_article():
    game_id = str(ObjectId())
    owner_u = _make_user_doc(1001)
    co_u = _make_user_doc(1002)
    part_u = _make_user_doc(1003)
    out_u = _make_user_doc(9999)

    private_game = _sample_game(
        game_id,
        created_by=owner_u["_id"],
        co_organizers=[co_u["_id"]],
        is_public=False,
    )
    public_game = _sample_game(
        game_id,
        created_by=owner_u["_id"],
        is_public=True,
    )

    def make_iq(user_id: int, query_text: str):
        iq = MagicMock()
        iq.query = query_text
        iq.from_user = MagicMock(id=user_id)
        iq.answer = AsyncMock()
        return iq

    # 1. Owner querying private game -> 1 InlineQueryResultArticle with reply_markup
    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=private_game)
    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[])
    part_repo.get_player = AsyncMock(return_value=None)
    user_repo = _make_user_repo_for_docs(owner_u, co_u, part_u, out_u)

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
    ):
        iq_owner = make_iq(1001, f"game_{game_id}")
        await handle_inline_query(iq_owner)

        iq_owner.answer.assert_awaited_once()
        results = iq_owner.answer.call_args.args[0]
        assert len(results) == 1
        article = results[0]
        assert isinstance(article, InlineQueryResultArticle)
        assert article.id == f"game_{game_id}"
        assert article.reply_markup is not None
        assert isinstance(article.input_message_content, InputTextMessageContent)
        assert article.input_message_content.parse_mode == "HTML"
        assert iq_owner.answer.call_args.kwargs == {"cache_time": 0, "is_personal": True}

        # 2. Co-organizer querying private game -> 1 result
        iq_co = make_iq(1002, f"game_{game_id}")
        await handle_inline_query(iq_co)
        assert len(iq_co.answer.call_args.args[0]) == 1

        # 3. Outsider querying private game -> []
        iq_outsider = make_iq(9999, f"game_{game_id}")
        await handle_inline_query(iq_outsider)
        assert iq_outsider.answer.call_args.args[0] == []
        assert iq_outsider.answer.call_args.kwargs == {"cache_time": 0, "is_personal": True}

        # 4. Active participant (confirmed/reserve) querying private game -> 1 result; declined -> []
        part_repo.get_player = AsyncMock(return_value={"user_id": part_u["_id"], "status": "confirmed"})
        iq_part = make_iq(1003, f"game_{game_id}")
        await handle_inline_query(iq_part)
        assert len(iq_part.answer.call_args.args[0]) == 1

        part_repo.get_player = AsyncMock(return_value={"user_id": part_u["_id"], "status": "declined"})
        iq_declined = make_iq(1003, f"game_{game_id}")
        await handle_inline_query(iq_declined)
        assert iq_declined.answer.call_args.args[0] == []

        # 5. Outsider querying public game -> 1 result
        game_repo.get = AsyncMock(return_value=public_game)
        part_repo.get_player = AsyncMock(return_value=None)
        iq_public = make_iq(9999, f"game_{game_id}")
        await handle_inline_query(iq_public)
        assert len(iq_public.answer.call_args.args[0]) == 1

        # 6. Invalid ObjectId -> []
        iq_invalid = make_iq(1001, "game_not-an-id")
        await handle_inline_query(iq_invalid)
        assert iq_invalid.answer.call_args.args[0] == []


@pytest.mark.asyncio
async def test_inline_query_empty_returns_managers_active_games():
    u1 = _make_user_doc(1001)
    u2 = _make_user_doc(2002)
    g1 = _sample_game(title="Среда 19:00", created_by=u1["_id"])
    g2 = _sample_game(title="Пятница 20:00", created_by=u2["_id"], co_organizers=[u1["_id"]])

    game_repo = MagicMock()
    game_repo.list_active_by_manager = AsyncMock(return_value=[g1, g2])
    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[])
    user_repo = _make_user_repo_for_docs(u1, u2)

    iq = MagicMock()
    iq.query = ""
    iq.from_user = MagicMock(id=1001)
    iq.answer = AsyncMock()

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
    ):
        await handle_inline_query(iq)

        game_repo.list_active_by_manager.assert_awaited_once_with(u1["_id"], limit=10, club_ids=[])
        iq.answer.assert_awaited_once()
        results = iq.answer.call_args.args[0]
        assert len(results) == 2
        assert all(isinstance(item, InlineQueryResultArticle) for item in results)
        assert {item.id for item in results} == {f"game_{g1['_id']}", f"game_{g2['_id']}"}
        assert iq.answer.call_args.kwargs == {"cache_time": 0, "is_personal": True}

        # Free-text filter on title
        iq_filtered = MagicMock()
        iq_filtered.query = "пятница"
        iq_filtered.from_user = MagicMock(id=1001)
        iq_filtered.answer = AsyncMock()
        await handle_inline_query(iq_filtered)
        filtered_results = iq_filtered.answer.call_args.args[0]
        assert len(filtered_results) == 1
        assert filtered_results[0].id == f"game_{g2['_id']}"


@pytest.mark.asyncio
async def test_chosen_inline_result_records_inline_message_id():
    game_id = str(ObjectId())
    u = _make_user_doc(555)

    game_repo = MagicMock()
    game_repo.add_inline_message = AsyncMock()
    user_repo = _make_user_repo_for_docs(u)

    chosen = MagicMock()
    chosen.result_id = f"game_{game_id}"
    chosen.inline_message_id = "inl_123"
    chosen.from_user = MagicMock(id=555)

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
    ):
        await handle_chosen_inline_result(chosen)

        game_repo.add_inline_message.assert_awaited_once_with(
            game_id,
            "inl_123",
            shared_by=u["_id"],
        )

        # Invalid or missing inline_message_id / result_id -> ignored
        game_repo.add_inline_message.reset_mock()
        for bad_chosen in (
            MagicMock(result_id=f"game_{game_id}", inline_message_id=None, from_user=MagicMock(id=555)),
            MagicMock(result_id="game_invalid", inline_message_id="inl_1", from_user=MagicMock(id=555)),
            MagicMock(result_id="other_123", inline_message_id="inl_1", from_user=MagicMock(id=555)),
        ):
            await handle_chosen_inline_result(bad_chosen)
        game_repo.add_inline_message.assert_not_awaited()


@pytest.mark.asyncio
async def test_capture_inline_message_if_present():
    game_id = str(ObjectId())
    u = _make_user_doc(777)

    game_repo = MagicMock()
    game_repo.add_inline_message = AsyncMock()
    user_repo = _make_user_repo_for_docs(u)

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
    ):
        cb_inline = MagicMock(inline_message_id="inl_999", from_user=MagicMock(id=777))
        await capture_inline_message_if_present(game_id, cb_inline)
        game_repo.add_inline_message.assert_awaited_once_with(game_id, "inl_999", shared_by=u["_id"])

        game_repo.add_inline_message.reset_mock()
        cb_group = MagicMock(inline_message_id=None, from_user=MagicMock(id=777))
        await capture_inline_message_if_present(game_id, cb_group)
        game_repo.add_inline_message.assert_not_awaited()

        # Unconfigured MagicMock where inline_message_id is a MagicMock rather than str
        cb_mock = MagicMock(from_user=MagicMock(id=777))
        await capture_inline_message_if_present(game_id, cb_mock)
        game_repo.add_inline_message.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["cancelled", "closed"])
async def test_inline_query_by_game_id_excludes_cancelled_and_closed(status: str):
    game_id = str(ObjectId())
    owner_u = _make_user_doc(1001)
    game = _sample_game(
        game_id,
        created_by=owner_u["_id"],
        is_public=True,
        status=status,
    )

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[])
    user_repo = _make_user_repo_for_docs(owner_u)

    iq = MagicMock()
    iq.query = f"game_{game_id}"
    iq.from_user = MagicMock(id=1001)
    iq.answer = AsyncMock()

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
    ):
        await handle_inline_query(iq)

    iq.answer.assert_awaited_once_with([], cache_time=0, is_personal=True)


@pytest.mark.asyncio
async def test_new_game_allowed_for_regular_user_and_enforces_limit():
    from app.bot.handlers import new_game

    u = _make_user_doc(5001, first_name="Alex")
    chat_id = -100777
    game_id = ObjectId()
    created_game = _sample_game(str(game_id), created_by=u["_id"])

    def make_msg():
        m = MagicMock()
        m.from_user = MagicMock(id=5001, first_name="Alex", last_name=None, username="alex")
        m.chat = MagicMock(id=chat_id, type="supergroup", title="Sunday Football")
        m.text = "/new_game 2099-11-06 19:00"
        m.bot = MagicMock()
        m.reply = AsyncMock()
        m.delete = AsyncMock(
            side_effect=TelegramBadRequest(
                DeleteMessage(chat_id=chat_id, message_id=10),
                "Bad Request: message can't be deleted",
            )
        )
        return m

    user_repo = _make_user_repo_for_docs(u)

    game_repo = MagicMock()
    game_repo.count_active_by_owner = AsyncMock(return_value=0)
    game_repo.create_game = AsyncMock(return_value=created_game)
    game_repo.set_message_id = AsyncMock()
    game_repo.add_linked_message = AsyncMock()

    chat_repo = MagicMock()
    chat_repo.get_by_chat_id = AsyncMock(return_value=None)
    chat_repo.upsert_chat = AsyncMock()
    chat_repo.add_member = AsyncMock()

    settings_repo = MagicMock()
    settings_repo.get_default_location = AsyncMock(return_value=None)

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.chats.ChatRepository", return_value=chat_repo),
        patch("app.repositories.settings.SettingsRepository", return_value=settings_repo),
        patch("app.services.rich_message.send_game_message", new_callable=AsyncMock, return_value=MagicMock(message_id=222)),
    ):
        msg = make_msg()
        await new_game(msg)

        user_repo.upsert_from_telegram.assert_awaited_once_with(
            msg.from_user, is_super_admin=False, mark_bot_started=False
        )
        game_repo.count_active_by_owner.assert_awaited_once_with(u["_id"])
        game_repo.create_game.assert_awaited_once()
        chat_repo.upsert_chat.assert_awaited_once_with(
            chat_id, "Sunday Football", "supergroup", added_by=u["_id"]
        )
        chat_repo.add_member.assert_awaited_once_with(chat_id, u["_id"])
        msg.reply.assert_not_awaited()

        # Limit enforcement when count_active_by_owner == 5
        game_repo.create_game.reset_mock()
        game_repo.count_active_by_owner = AsyncMock(return_value=5)
        msg_limit = make_msg()
        await new_game(msg_limit)

        game_repo.create_game.assert_not_awaited()
        msg_limit.reply.assert_awaited_once()
        assert "лимит" in msg_limit.reply.call_args.args[0].lower()


@pytest.mark.asyncio
async def test_game_settings_in_group_opens_callers_own_game():
    from app.bot.handlers import game_settings

    chat_id = -100888
    org_a = _make_user_doc(1101)
    org_b = _make_user_doc(1102)
    game_a = _sample_game(created_by=org_a["_id"])
    game_b = _sample_game(created_by=org_b["_id"])

    async def fake_get_manageable(cid, uid, is_super_admin=False, club_ids=None):
        assert cid == chat_id
        assert is_super_admin is False
        return game_a if uid == org_a["_id"] else game_b

    game_repo = MagicMock()
    game_repo.get_manageable_for_chat_by_user = AsyncMock(side_effect=fake_get_manageable)
    user_repo = _make_user_repo_for_docs(org_a, org_b)

    def make_msg(uid: int):
        m = MagicMock()
        m.from_user = MagicMock(id=uid)
        m.chat = MagicMock(id=chat_id, type="supergroup")
        m.bot = MagicMock()
        m.delete = AsyncMock()
        return m

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.bot.dialogs.send_private_admin_menu", new_callable=AsyncMock, return_value=MagicMock()) as mock_menu,
    ):
        msg_a = make_msg(1101)
        msg_b = make_msg(1102)
        await game_settings(msg_a)
        await game_settings(msg_b)

        assert game_repo.get_manageable_for_chat_by_user.await_count == 2
        assert mock_menu.await_count == 2
        assert mock_menu.await_args_list[0].args == (msg_a.bot, 1101, game_a)
        assert mock_menu.await_args_list[1].args == (msg_b.bot, 1102, game_b)


@pytest.mark.asyncio
async def test_inline_card_manage_button_with_no_message_and_no_dm_queues_pending():
    from app.bot.dialogs import PENDING_PRIVATE_ACTIONS, process_pending_private_action
    from app.bot.handlers import admin_callback

    u = _make_user_doc(2001)
    game_id = str(ObjectId())
    game = _sample_game(game_id, created_by=u["_id"])
    PENDING_PRIVATE_ACTIONS.pop(2001, None)

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    game_repo.add_inline_message = AsyncMock()
    user_repo = _make_user_repo_for_docs(u)

    cb = MagicMock()
    cb.data = f"admin:{game_id}:settings"
    cb.from_user = MagicMock(id=2001)
    cb.message = None
    cb.inline_message_id = "inl_99"
    cb.bot = MagicMock()
    cb.answer = AsyncMock()
    state = AsyncMock()

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.bot.dialogs.send_private_message", new_callable=AsyncMock, return_value=None),
    ):
        await admin_callback(cb, state)

    game_repo.add_inline_message.assert_awaited_once_with(game_id, "inl_99", shared_by=u["_id"])
    assert PENDING_PRIVATE_ACTIONS[2001] == {"type": "open_admin_menu", "game_id": game_id}
    cb.answer.assert_awaited_once()
    assert cb.answer.call_args.kwargs.get("show_alert") is True

    # Sending /start in DM afterwards opens admin menu via pending action
    start_msg = MagicMock()
    start_msg.chat = MagicMock(type="private")
    start_msg.from_user = MagicMock(id=2001)
    start_msg.bot = MagicMock()
    start_msg.answer = AsyncMock()

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.bot.dialogs.send_private_admin_menu", new_callable=AsyncMock, return_value=MagicMock()) as mock_menu,
    ):
        handled = await process_pending_private_action(start_msg)

    assert handled is True
    mock_menu.assert_awaited_once()
    assert mock_menu.await_args.args == (start_msg.bot, 2001, game)
    assert 2001 not in PENDING_PRIVATE_ACTIONS


@pytest.mark.asyncio
async def test_non_organizer_clicking_manage_gets_alert():
    from app.bot.handlers import admin_callback

    game_id = str(ObjectId())
    owner_u = _make_user_doc(1001)
    co_u = _make_user_doc(1002)
    out_u = _make_user_doc(9999)
    game = _sample_game(game_id, created_by=owner_u["_id"], co_organizers=[co_u["_id"]])

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    user_repo = _make_user_repo_for_docs(owner_u, co_u, out_u)

    cb = MagicMock()
    cb.data = f"admin:{game_id}:settings"
    cb.from_user = MagicMock(id=9999)
    cb.message = MagicMock(chat=MagicMock(id=-1001, type="supergroup"), message_id=10)
    cb.inline_message_id = None
    cb.bot = MagicMock()
    cb.answer = AsyncMock()
    state = AsyncMock()

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.bot.dialogs.send_private_admin_menu", new_callable=AsyncMock) as mock_menu,
    ):
        await admin_callback(cb, state)

    mock_menu.assert_not_awaited()
    cb.answer.assert_awaited_once_with("Управление доступно только организатору", show_alert=True)


@pytest.mark.asyncio
async def test_co_organizer_add_remove_and_transfer_ownership_callbacks(monkeypatch):
    from app.bot.handlers import organizer_callback

    monkeypatch.setenv("MAX_CO_ORGANIZERS_PER_GAME", "2")
    owner_u = _make_user_doc(1001, first_name="Owner")
    co_u = _make_user_doc(1002, first_name="Co")
    target_u = _make_user_doc(1003, first_name="Pasha")
    game_id = str(ObjectId())

    base_game = _sample_game(game_id, created_by=owner_u["_id"], co_organizers=[])
    with_co_game = _sample_game(game_id, created_by=owner_u["_id"], co_organizers=[target_u["_id"]])
    transferred_game = _sample_game(game_id, created_by=target_u["_id"], co_organizers=[owner_u["_id"]])

    game_repo = MagicMock()
    game_repo.get = AsyncMock(side_effect=[base_game, with_co_game, with_co_game, base_game, with_co_game, with_co_game, base_game])
    game_repo.add_co_organizer = AsyncMock(return_value=True)
    game_repo.remove_co_organizer = AsyncMock(return_value=True)
    game_repo.count_active_by_owner = AsyncMock(return_value=0)
    game_repo.transfer_ownership = AsyncMock(return_value=transferred_game)

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[
        {"_id": ObjectId(), "user_id": target_u["_id"], "type": "player", "status": "confirmed", "display_name": "Pasha"}
    ])

    user_repo = _make_user_repo_for_docs(owner_u, co_u, target_u)

    def make_cb(data: str, uid: int):
        cb = MagicMock()
        cb.data = data
        cb.from_user = MagicMock(id=uid)
        cb.message = MagicMock(chat=MagicMock(id=uid, type="private"), message_id=50)
        cb.message.edit_text = AsyncMock()
        cb.inline_message_id = None
        cb.bot = MagicMock()
        cb.answer = AsyncMock()
        return cb

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.bot.dialogs.send_private_message", new_callable=AsyncMock) as mock_send_pm,
    ):
        # 1. Owner adds co-organizer via oa:
        cb_add = make_cb(f"oa:{game_id}:{target_u['_id']}", 1001)
        await organizer_callback(cb_add)
        game_repo.add_co_organizer.assert_awaited_once_with(game_id, target_u["_id"], max_co_organizers=2)
        cb_add.message.edit_text.assert_awaited_once()

        # 2. Owner removes co-organizer via or:
        cb_rem = make_cb(f"or:{game_id}:{target_u['_id']}", 1001)
        await organizer_callback(cb_rem)
        game_repo.remove_co_organizer.assert_awaited_once_with(game_id, target_u["_id"])
        cb_rem.message.edit_text.assert_awaited_once()

        # 3. Co-organizer attempting oa: is rejected
        game_repo.add_co_organizer.reset_mock()
        cb_co = make_cb(f"oa:{game_id}:{target_u['_id']}", 1002)
        await organizer_callback(cb_co)
        game_repo.add_co_organizer.assert_not_awaited()
        cb_co.answer.assert_awaited_once()
        assert cb_co.answer.call_args.kwargs.get("show_alert") is True

        # 4. Owner confirms transfer via oc: -> notifies new owner in DM
        cb_tr = make_cb(f"oc:{game_id}:{target_u['_id']}", 1001)
        await organizer_callback(cb_tr)
        game_repo.transfer_ownership.assert_awaited_once_with(game_id, target_u["_id"], max_co_organizers=2)
        mock_send_pm.assert_awaited_once()
        assert mock_send_pm.await_args.args[1] == 1003


@pytest.mark.asyncio
async def test_personal_card_used_on_payment_start_without_overwriting_global():
    from app.bot.collection import execute_start_payments
    from app.bot.dialogs import PENDING_DURATION_INPUTS
    from app.bot.handlers import admin_payment_duration_input

    owner_u = _make_user_doc(3001)
    game_id = str(ObjectId())
    game = _sample_game(game_id, created_by=owner_u["_id"], status="finished")
    PENDING_DURATION_INPUTS[3001] = {"game_id": game_id}

    db = MagicMock()
    db.games.update_one = AsyncMock(return_value=MagicMock(matched_count=1))

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)

    user_repo = _make_user_repo_for_docs(owner_u)
    user_repo.get_default_payment_details = AsyncMock(
        return_value={"card_number": "5168 1111 2222 3333", "recipient": "Личный Организатор"}
    )

    settings_repo = MagicMock()
    settings_repo.get_default_payment_details = AsyncMock(
        return_value={"card_number": "4441 9999 8888 7777", "recipient": "Global Admin"}
    )
    settings_repo.set_default_payment_details = AsyncMock()

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[{"_id": ObjectId(), "status": "confirmed"}])

    pay_repo = MagicMock()
    pay_repo.ensure_for_game = AsyncMock()

    msg = MagicMock()
    msg.from_user = MagicMock(id=3001)
    msg.text = "90"
    msg.answer = AsyncMock()
    state = AsyncMock()

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=db),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.settings.SettingsRepository", return_value=settings_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.payments.PaymentRepository", return_value=pay_repo),
        patch("app.bot.cards.update_game_message", new_callable=AsyncMock),
    ):
        await admin_payment_duration_input(msg, state)

        user_repo.get_default_payment_details.assert_awaited_once_with(owner_u["_id"])
        settings_repo.get_default_payment_details.assert_not_awaited()
        assert "5168 1111 2222 3333" in msg.answer.call_args.args[0]

        await execute_start_payments(
            MagicMock(),
            game_id,
            90,
            "5168 4444 5555 6666",
            "Личный Организатор",
            actor_telegram_id=3001,
            actor_user=owner_u,
        )

        user_repo.set_default_payment_details.assert_awaited_once_with(
            owner_u["_id"], "5168 4444 5555 6666", "Личный Организатор"
        )
        settings_repo.set_default_payment_details.assert_not_awaited()


@pytest.mark.asyncio
async def test_check_and_notify_all_paid_notifies_owner_and_co_organizers():
    from app.bot.payments import check_and_notify_all_paid

    game_id = str(ObjectId())
    p1_id = ObjectId()
    u1 = _make_user_doc(1001)
    u2 = _make_user_doc(1002)
    u3 = _make_user_doc(1003)
    game = _sample_game(
        game_id,
        created_by=u1["_id"],
        co_organizers=[u2["_id"], u3["_id"]],
        status="payment_collection",
    )
    game["price"] = 100

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    game_repo.try_mark_all_paid_notified = AsyncMock(return_value=True)

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[{"_id": p1_id, "status": "confirmed"}])

    pay_repo = MagicMock()
    pay_repo.list_by_game = AsyncMock(
        return_value=[{"participant_id": p1_id, "status": "paid", "payment_method": "card", "amount": 100}]
    )
    user_repo = _make_user_repo_for_docs(u1, u2, u3)

    bot = MagicMock()
    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.payments.PaymentRepository", return_value=pay_repo),
        patch("app.bot.dialogs.send_private_message", new_callable=AsyncMock) as mock_send_pm,
    ):
        await check_and_notify_all_paid(bot, game_id)

    notified_ids = [call.args[1] for call in mock_send_pm.await_args_list]
    assert notified_ids == [1001, 1002, 1003]


@pytest.mark.asyncio
async def test_my_games_command_lists_managed_games():
    from app.bot.handlers import my_games_cmd

    u = _make_user_doc(4001)
    other = _make_user_doc(9999)
    g1 = _sample_game(title="Среда 19:00", created_by=u["_id"])
    g2 = _sample_game(title="Суббота 11:00", created_by=other["_id"], co_organizers=[u["_id"]])

    game_repo = MagicMock()
    game_repo.list_active_by_manager = AsyncMock(return_value=[g1, g2])
    user_repo = _make_user_repo_for_docs(u, other)

    msg = MagicMock()
    msg.from_user = MagicMock(id=4001)
    msg.chat = MagicMock(id=4001, type="private")
    msg.bot = MagicMock()
    msg.answer = AsyncMock()

    with (
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
    ):
        await my_games_cmd(msg)

    game_repo.list_active_by_manager.assert_awaited_once_with(u["_id"], club_ids=[])
    msg.answer.assert_awaited_once()
    kb = msg.answer.call_args.kwargs.get("reply_markup")
    assert isinstance(kb, InlineKeyboardMarkup)
    callbacks = [btn.callback_data for row in kb.inline_keyboard for btn in row]
    assert callbacks == [f"admin:{g1['_id']}:settings", f"admin:{g2['_id']}:settings"]


@pytest.mark.asyncio
async def test_admin_toggle_public_and_orgs_and_transfer_menu(monkeypatch):
    from app.bot.handlers import admin_callback

    monkeypatch.setenv("MAX_CO_ORGANIZERS_PER_GAME", "7")
    owner_u = _make_user_doc(1001, first_name="Owner")
    co_u = _make_user_doc(1002, first_name="Саша")
    cand_u = _make_user_doc(1003, first_name="Дима")
    game_id = str(ObjectId())
    game_private = _sample_game(game_id, created_by=owner_u["_id"], co_organizers=[co_u["_id"]], is_public=False)
    game_public = _sample_game(game_id, created_by=owner_u["_id"], co_organizers=[co_u["_id"]], is_public=True)

    game_repo = MagicMock()
    game_repo.get = AsyncMock(
        side_effect=[game_private, game_public, game_private, game_private, game_private, game_private, game_private]
    )
    game_repo.set_public = AsyncMock(return_value=True)

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[
        {"_id": ObjectId(), "user_id": cand_u["_id"], "type": "player", "status": "confirmed", "display_name": "Дима"}
    ])

    user_repo = _make_user_repo_for_docs(owner_u, co_u, cand_u)

    def make_cb(data: str, uid: int):
        cb = MagicMock()
        cb.data = data
        cb.from_user = MagicMock(id=uid)
        cb.message = MagicMock(chat=MagicMock(id=uid, type="private"), message_id=88)
        cb.message.edit_text = AsyncMock()
        cb.inline_message_id = None
        cb.bot = MagicMock()
        cb.answer = AsyncMock()
        return cb

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
    ):
        # 1. Co-organizer toggles public
        cb_pub = make_cb(f"admin:{game_id}:toggle_public", 1002)
        await admin_callback(cb_pub, AsyncMock())
        game_repo.set_public.assert_awaited_once_with(game_id, True)
        kb_pub = cb_pub.message.edit_text.call_args.kwargs["reply_markup"]
        cb_data_pub = [b.callback_data for row in kb_pub.inline_keyboard for b in row]
        assert f"admin:{game_id}:orgs" not in cb_data_pub  # hidden for co-organizer

        # 2. Co-organizer denied orgs menu
        cb_co_orgs = make_cb(f"admin:{game_id}:orgs", 1002)
        await admin_callback(cb_co_orgs, AsyncMock())
        cb_co_orgs.answer.assert_awaited_once()
        assert cb_co_orgs.answer.call_args.kwargs.get("show_alert") is True

        # 3. Owner opens orgs menu -> sees or: and oa:
        cb_owner_orgs = make_cb(f"admin:{game_id}:orgs", 1001)
        await admin_callback(cb_owner_orgs, AsyncMock())
        assert "(1/7)" in cb_owner_orgs.message.edit_text.call_args.args[0]
        kb_orgs = cb_owner_orgs.message.edit_text.call_args.kwargs["reply_markup"]
        cb_data_orgs = [b.callback_data for row in kb_orgs.inline_keyboard for b in row]
        assert f"or:{game_id}:{co_u['_id']}" in cb_data_orgs
        assert f"oa:{game_id}:{cand_u['_id']}" in cb_data_orgs

        # 4. Owner opens transfer_menu -> sees ot: for co-organizer and candidate
        cb_tr = make_cb(f"admin:{game_id}:transfer_menu", 1001)
        await admin_callback(cb_tr, AsyncMock())
        kb_tr = cb_tr.message.edit_text.call_args.kwargs["reply_markup"]
        cb_data_tr = [b.callback_data for row in kb_tr.inline_keyboard for b in row]
        assert f"ot:{game_id}:{co_u['_id']}" in cb_data_tr
        assert f"ot:{game_id}:{cand_u['_id']}" in cb_data_tr


@pytest.mark.asyncio
async def test_organizer_callback_enforces_limit_and_owner_self_add(monkeypatch):
    from app.bot.handlers import organizer_callback

    monkeypatch.setenv("MAX_CO_ORGANIZERS_PER_GAME", "1")
    owner_u = _make_user_doc(1001)
    extra_u = _make_user_doc(999)
    game_id = str(ObjectId())
    full_game = _sample_game(
        game_id,
        created_by=owner_u["_id"],
        co_organizers=[ObjectId()],
    )

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=full_game)
    game_repo.add_co_organizer = AsyncMock()
    user_repo = _make_user_repo_for_docs(owner_u, extra_u)

    def make_cb(data: str):
        cb = MagicMock()
        cb.data = data
        cb.from_user = MagicMock(id=1001)
        cb.message = MagicMock(chat=MagicMock(id=1001, type="private"), message_id=90)
        cb.inline_message_id = None
        cb.bot = MagicMock()
        cb.answer = AsyncMock()
        return cb

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
    ):
        cb_self = make_cb(f"oa:{game_id}:{owner_u['_id']}")
        await organizer_callback(cb_self)
        game_repo.add_co_organizer.assert_not_awaited()
        assert cb_self.answer.call_args.kwargs.get("show_alert") is True

        cb_limit = make_cb(f"oa:{game_id}:{extra_u['_id']}")
        await organizer_callback(cb_limit)
        game_repo.add_co_organizer.assert_not_awaited()
        assert cb_limit.answer.call_args.kwargs.get("show_alert") is True


@pytest.mark.asyncio
async def test_broadcast_menu_and_publish_isolation():
    from app.bot.handlers import admin_callback

    owner_u = _make_user_doc(1001)
    game_id = str(ObjectId())
    game = _sample_game(game_id, created_by=owner_u["_id"])
    accessible_chats = [{"chat_id": -1001, "title": "Моя группа", "type": "supergroup"}]

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    game_repo.add_linked_message = AsyncMock()

    part_repo = MagicMock()
    part_repo.list_by_game = AsyncMock(return_value=[])
    user_repo = _make_user_repo_for_docs(owner_u)

    db = MagicMock()
    db.chats.find_one = AsyncMock(return_value={"chat_id": -1001, "title": "Моя группа"})

    def make_cb(data: str):
        cb = MagicMock()
        cb.data = data
        cb.from_user = MagicMock(id=1001)
        cb.message = MagicMock(chat=MagicMock(id=1001, type="private"), message_id=40)
        cb.message.edit_text = AsyncMock()
        cb.inline_message_id = None
        cb.bot = MagicMock()
        cb.answer = AsyncMock()
        return cb

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=db),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.services.chat_access.list_accessible_chats", new_callable=AsyncMock, return_value=accessible_chats) as mock_list_chats,
        patch("app.services.chat_access.verify_user_can_publish_to_chat", new_callable=AsyncMock, side_effect=[False, True]) as mock_verify,
        patch("app.services.rich_message.send_game_message", new_callable=AsyncMock, return_value=MagicMock(message_id=555, photo=[object()])) as mock_send_game,
    ):
        # 1. broadcast_menu lists only accessible chats
        cb_menu = make_cb(f"admin:{game_id}:broadcast_menu")
        await admin_callback(cb_menu, AsyncMock())
        mock_list_chats.assert_awaited_once()
        kb = cb_menu.message.edit_text.call_args.kwargs["reply_markup"]
        cb_data = [b.callback_data for row in kb.inline_keyboard for b in row if b.callback_data]
        assert f"admin:{game_id}:pub:-1001" in cb_data

        # 2. Publishing to unauthorized chat -100999 is blocked
        cb_denied = make_cb(f"admin:{game_id}:pub:-100999")
        await admin_callback(cb_denied, AsyncMock())
        mock_send_game.assert_not_awaited()
        assert cb_denied.answer.call_args.kwargs.get("show_alert") is True

        # 3. Publishing to authorized chat -1001 succeeds
        cb_ok = make_cb(f"admin:{game_id}:pub:-1001")
        await admin_callback(cb_ok, AsyncMock())
        mock_send_game.assert_awaited_once()
        assert mock_send_game.await_args.kwargs["photo"].startswith(b"\xff\xd8")
        game_repo.add_linked_message.assert_awaited_once_with(game_id, -1001, 555, "Моя группа", photo=True)
        assert mock_verify.await_count == 2


@pytest.mark.asyncio
async def test_group_member_tracking_and_inline_capture_on_player_and_payment_callbacks():
    from app.bot.handlers import game_callback, payment_callback

    u = _make_user_doc(7001, first_name="Alex")
    chat_id = -100333
    game_id = str(ObjectId())
    game_open = _sample_game(game_id, status="registration_open")
    game_pay = _sample_game(game_id, status="payment_collection")

    game_repo = MagicMock()
    game_repo.get = AsyncMock(side_effect=[game_open, game_open, game_pay, game_pay])
    game_repo.add_inline_message = AsyncMock()
    game_repo.reset_all_paid_notified = AsyncMock()

    part_repo = MagicMock()
    part_repo.get_player = AsyncMock(return_value={"status": "confirmed"})
    part_repo.join_player = AsyncMock(return_value={"status": "confirmed", "display_name": "Alex"})

    pay_repo = MagicMock()
    pay_repo.toggle_payment_by_user = AsyncMock(
        return_value={"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}
    )

    chat_repo = MagicMock()
    chat_repo.add_member = AsyncMock()

    user_repo = _make_user_repo_for_docs(u)

    cb_group = MagicMock()
    cb_group.data = f"game:{game_id}:join"
    cb_group.from_user = MagicMock(id=7001, full_name="Alex", username="alex")
    cb_group.message = MagicMock(chat=MagicMock(id=chat_id, type="supergroup"))
    cb_group.inline_message_id = None
    cb_group.bot = MagicMock()
    cb_group.answer = AsyncMock()

    cb_inline_pay = MagicMock()
    cb_inline_pay.data = f"pay:{game_id}:card"
    cb_inline_pay.from_user = MagicMock(id=7001)
    cb_inline_pay.message = None
    cb_inline_pay.inline_message_id = "inl_pay_1"
    cb_inline_pay.bot = MagicMock()
    cb_inline_pay.answer = AsyncMock()

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.payments.PaymentRepository", return_value=pay_repo),
        patch("app.repositories.chats.ChatRepository", return_value=chat_repo),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.bot.cards.update_game_message", new_callable=AsyncMock),
        patch("app.bot.payments.check_and_notify_all_paid", new_callable=AsyncMock),
    ):
        await game_callback(cb_group, AsyncMock())
        chat_repo.add_member.assert_awaited_once_with(chat_id, u["_id"])

        await payment_callback(cb_inline_pay)
        game_repo.add_inline_message.assert_awaited_once_with(game_id, "inl_pay_1", shared_by=u["_id"])


@pytest.mark.asyncio
async def test_personal_location_and_fsm_per_game_authorization():
    from app.bot.editing import _apply_location_update
    from app.bot.handlers import admin_edit_value

    owner_u = _make_user_doc(1001)
    out_u = _make_user_doc(9999)
    game_id = str(ObjectId())
    game = _sample_game(game_id, created_by=owner_u["_id"])

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    game_repo.update_location = AsyncMock()
    game_repo.update_hourly_rate = AsyncMock()

    user_repo = _make_user_repo_for_docs(owner_u, out_u)

    settings_repo = MagicMock()
    settings_repo.set_default_location = AsyncMock()

    state = AsyncMock()
    state.get_data = AsyncMock(return_value={"game_id": game_id, "edit_action": "edit_price", "admin_message_id": 77})
    state.clear = AsyncMock()

    loc = {"title": "Поле А", "address": "ул. 1", "latitude": 50.45, "longitude": 30.52}

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.settings.SettingsRepository", return_value=settings_repo),
        patch("app.bot.cards.update_game_message", new_callable=AsyncMock),
    ):
        # Owner saves personal location without overwriting global
        msg_owner = MagicMock()
        msg_owner.from_user = MagicMock(id=1001)
        msg_owner.chat = MagicMock(id=1001, type="private")
        msg_owner.bot = MagicMock()
        msg_owner.bot.edit_message_text = AsyncMock()
        msg_owner.delete = AsyncMock()
        msg_owner.answer = AsyncMock()

        await _apply_location_update(msg_owner, state, loc)
        user_repo.set_default_location.assert_awaited_once_with(
            owner_u["_id"], title="Поле А", address="ул. 1", latitude=50.45, longitude=30.52
        )
        settings_repo.set_default_location.assert_not_awaited()

        # Outsider attempting FSM edit is rejected and state cleared
        msg_out = MagicMock()
        msg_out.from_user = MagicMock(id=9999)
        msg_out.text = "999"
        msg_out.delete = AsyncMock()
        msg_out.answer = AsyncMock()
        state.clear.reset_mock()

        await admin_edit_value(msg_out, state)
        game_repo.update_hourly_rate.assert_not_awaited()
        state.clear.assert_awaited_once()


@pytest.mark.asyncio
async def test_vr_and_pf_per_game_authorization():
    from app.bot.handlers import friend_payment_callback, toggle_roster_verification

    owner_u = _make_user_doc(1001)
    co_u = _make_user_doc(1002)
    out_u = _make_user_doc(9999)
    game_id = str(ObjectId())
    part_id = str(ObjectId())
    game = _sample_game(game_id, created_by=owner_u["_id"], co_organizers=[co_u["_id"]], status="payment_collection")

    game_repo = MagicMock()
    game_repo.get = AsyncMock(return_value=game)
    game_repo.reset_all_paid_notified = AsyncMock()

    part_repo = MagicMock()
    part_repo.get = AsyncMock(return_value={
        "_id": ObjectId(part_id),
        "game_id": ObjectId(game_id),
        "added_by_user_id": ObjectId(),
        "type": "friend",
        "status": "confirmed",
        "display_name": "Друг",
    })
    part_repo.list_friends_by_user = AsyncMock(return_value=[])

    pay_repo = MagicMock()
    pay_repo.toggle_payment_method = AsyncMock(
        return_value={"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}
    )
    pay_repo.list_by_game = AsyncMock(return_value=[])
    user_repo = _make_user_repo_for_docs(owner_u, co_u, out_u)

    cb_vr_out = MagicMock(
        data=f"vr:{game_id}:{part_id}",
        from_user=MagicMock(id=9999),
        inline_message_id=None,
        message=None,
        bot=MagicMock(),
        answer=AsyncMock(),
    )
    cb_pf_co = MagicMock(
        data=f"pf:{part_id}:c",
        from_user=MagicMock(id=1002),
        inline_message_id=None,
        message=None,
        bot=MagicMock(),
        answer=AsyncMock(),
    )

    with (
        patch("app.bot.access.is_admin", return_value=False),
        patch("app.db.mongo.get_db", return_value=MagicMock()),
        patch("app.repositories.users.UserRepository", return_value=user_repo),
        patch("app.repositories.games.GameRepository", return_value=game_repo),
        patch("app.repositories.participants.ParticipantRepository", return_value=part_repo),
        patch("app.repositories.payments.PaymentRepository", return_value=pay_repo),
        patch("app.bot.cards.update_game_message", new_callable=AsyncMock),
        patch("app.bot.payments.check_and_notify_all_paid", new_callable=AsyncMock),
    ):
        await toggle_roster_verification(cb_vr_out)
        cb_vr_out.answer.assert_awaited_once_with("Управление доступно только организатору", show_alert=True)

        await friend_payment_callback(cb_pf_co)
        pay_repo.toggle_payment_method.assert_awaited_once_with(
            game_id, part_id, "card", co_u["_id"], is_admin=True, updated_by_user_id=co_u["_id"]
        )
