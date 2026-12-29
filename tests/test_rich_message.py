import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from bson import ObjectId
import pytest
from aiogram.exceptions import TelegramBadRequest

from app.services.render import (
    format_game_header,
    format_game_message,
    format_game_rich_blocks,
    format_game_rich_html,
    inline_game_text,
)
from app.services.rich_message import (
    InputRichBlockMap,
    InputRichMessage,
    SendRichMessage,
    EditMessageRich,
    build_game_rich_message,
    send_game_message,
    edit_game_message,
)


def test_signup_card_matches_in_both_chats_and_keeps_inline_consent():
    game = dict(title="Вечерний футбол", status="gathering", city="Кропивницкий",
                location={"title": "Арена"}, teams_count=2, players_per_team=5,
                start_at=datetime(2027, 1, 15, 17, tzinfo=timezone.utc), duration_minutes=90,
                max_players=10, target_players=10, hourly_rate=0)
    people = [dict(type="player", user_id=ObjectId(), status="confirmed", display_name=name)
              for name in ("Артём", "Саша", "Дима")]
    identities = {people[1]["user_id"]: ("Саша", False), people[2]["user_id"]: ("Дима", True)}
    with patch("app.services.render.get_settings") as settings:
        settings.return_value.default_timezone = "Europe/Kyiv"
        settings.return_value.webapp_url = "https://footbo.link"
        direct = format_game_message(game, people, group=True)
        inline = inline_game_text(game, people, identities)
    common = ("⚽ <b>Вечерний футбол · 5×5</b>\n⏳ Ждём подтверждения организатора\n"
              "📅 Пт, 15 января · 19:00–20:30\n📍 Кропивницкий · Арена\n💰 Бесплатно\n\n"
              "<b>Состав · 3 из 10</b>\n")
    assert direct == common + "1. Артём\n2. Саша\n3. Дима"
    assert inline == common + (
        f'1. Игрок\n2. Саша\n3. <a href="https://footbo.link/cabinet/players/{people[2]["user_id"]}">Дима</a>'
    )


def test_paid_signup_keeps_terms_map_privacy_and_reserve():
    game = dict(_id=ObjectId(), title="Матч 5х5", status="registration_closed", city="Город",
                location={"title": "Зал & парк", "latitude": 50.1, "longitude": 30.2},
                players_per_team=5, max_players=10, target_players=8,
                start_at=datetime(2027, 1, 15, 21, 30, tzinfo=timezone.utc), duration_minutes=90,
                hourly_rate=800, payment_timing="before")
    players = [dict(type="guest", status="reserve", display_name="<Гость>")]
    with patch("app.services.render.get_settings") as settings:
        settings.return_value.default_timezone = "Europe/Kyiv"
        settings.return_value.bot_username = "test_bot"
        direct = format_game_message(game, players, group=True)
        inline = inline_game_text(game, players, {})
    for message in (direct, inline):
        assert "5×5" not in message and "Запись закрыта" in message
        assert "23:30–16.01 01:00" in message and "Город · Зал &amp; парк" in message
        assert "800 грн/час" in message and "150 грн с игрока" in message and "до игры" in message
        assert "Состав · 0 из 10 · цель 8" in message
    assert "maps.google.com/?q=50.1,30.2" in direct and "50.1" not in inline
    assert direct.endswith("<b>Резерв</b>\n1. &lt;Гость&gt;")
    assert inline.endswith("<b>Резерв</b>\n1. Игрок")


def test_flexible_training_omits_technical_capacity_and_preserves_program():
    game = dict(title="Утренняя тренировка", kind="practice", status="gathering_closed",
                start_at=datetime(2027, 1, 15, 8, tzinfo=timezone.utc), duration_minutes=60,
                max_players=60, players_per_team=5, hourly_rate=0, flexible_capacity=True,
                program="Пасы & удары", coach="Антон")
    text = inline_game_text(game, [], {})
    assert text == format_game_message(game, [], group=True)
    assert "Запись закрыта" in text and "Площадка уточняется" in text
    assert "Пасы &amp; удары" in text and "Антон" in text
    assert text.endswith("<b>Состав · 0</b>") and "5×5" not in text


class TestRichMessage(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.game_with_loc = {
            "_id": ObjectId("64a8b79f2e3d4c5b6a7b8c9d"),
            "title": "Футбол в зале",
            "status": "registration_open",
            "start_at": datetime(2026, 11, 6, 19, 0, tzinfo=timezone.utc),
            "max_players": 15,
            "hourly_rate": 600,
            "duration_minutes": 90,
            "location": {
                "title": "Пед. Универ",
                "address": "ул. Шевченка 1",
                "latitude": 48.5145,
                "longitude": 32.2619,
            },
        }
        self.game_without_loc = {
            "_id": ObjectId("64a8b79f2e3d4c5b6a7b8c9d"),
            "title": "Футбол без локации",
            "status": "registration_open",
            "start_at": datetime(2026, 11, 6, 19, 0, tzinfo=timezone.utc),
            "max_players": 15,
            "hourly_rate": 600,
            "duration_minutes": 90,
        }
        self.participants = [
            {"_id": ObjectId("64a8b79f2e3d4c5b6a7b8c01"), "display_name": "Игрок 1", "status": "confirmed", "type": "user"},
            {"_id": ObjectId("64a8b79f2e3d4c5b6a7b8c02"), "display_name": "Игрок 2", "status": "confirmed", "type": "user"},
        ]

    def test_duration_icon_in_header_and_message(self):
        header = format_game_header(self.game_with_loc, 2)
        self.assertIn("⏱️ Длительность: <b>90 мин</b>", header)

        msg = format_game_message(self.game_with_loc, self.participants)
        self.assertIn("⏱️ Длительность: <b>90 мин</b>", msg)

    def test_input_rich_block_map_model(self):
        block = InputRichBlockMap(
            location={"latitude": 48.5145, "longitude": 32.2619},
            zoom=15,
            width=600,
            height=260,
        )
        self.assertEqual(block.type, "map")
        self.assertEqual(block.location.latitude, 48.5145)
        self.assertEqual(block.location.longitude, 32.2619)
        self.assertEqual(block.zoom, 15)
        self.assertEqual(block.width, 600)
        self.assertEqual(block.height, 260)

    def test_format_game_rich_blocks_with_location(self):
        blocks = format_game_rich_blocks(self.game_with_loc, self.participants)
        self.assertIsNotNone(blocks)
        self.assertEqual(len(blocks), 3)

        # Block 0: paragraph with header
        self.assertEqual(blocks[0]["type"], "paragraph")
        self.assertIn("Футбол в зале", blocks[0]["text"])
        self.assertIn("⏱️ Длительность: <b>90 мин</b>", blocks[0]["text"])
        self.assertIn("Пед. Универ", blocks[0]["text"])

        # Block 1: map
        self.assertEqual(blocks[1]["type"], "map")
        self.assertEqual(blocks[1]["location"]["latitude"], 48.5145)
        self.assertEqual(blocks[1]["location"]["longitude"], 32.2619)
        self.assertEqual(blocks[1]["zoom"], 15)

        # Block 2: paragraph with roster
        self.assertEqual(blocks[2]["type"], "paragraph")
        self.assertIn("Основной состав: <b>2 / 15</b>", blocks[2]["text"])
        self.assertIn("Игрок 1", blocks[2]["text"])

    def test_format_game_rich_blocks_without_location(self):
        blocks = format_game_rich_blocks(self.game_without_loc, self.participants)
        self.assertIsNone(blocks)

    def test_format_game_rich_html(self):
        html = format_game_rich_html(self.game_with_loc, self.participants)
        self.assertIsNotNone(html)
        self.assertIn("📍 <b>Пед. Универ</b>", html)
        self.assertIn("maps.google.com", html)
        self.assertIn("Футбол в зале", html)
        self.assertIn("Основной состав: <b>2 / 15</b>", html)

        html_none = format_game_rich_html(self.game_without_loc, self.participants)
        self.assertIsNone(html_none)

    def test_build_game_rich_message(self):
        msg = build_game_rich_message(self.game_with_loc, self.participants)
        self.assertIsNotNone(msg)
        self.assertIn("blocks", msg)
        self.assertEqual(len(msg["blocks"]), 3)

        msg_none = build_game_rich_message(self.game_without_loc, self.participants)
        self.assertIsNone(msg_none)

    async def test_send_game_message_with_payments(self):
        bot = AsyncMock()
        mock_result = MagicMock(message_id=999)
        bot.send_message = AsyncMock(return_value=mock_result)

        game = dict(self.game_with_loc)
        game["status"] = "payment_collection"
        game["price"] = 60
        payments = [
            {"participant_id": self.participants[0]["_id"], "status": "paid"},
            {"participant_id": self.participants[1]["_id"], "status": "not_played"},
        ]

        sent = await send_game_message(
            bot, chat_id=-1001, game=game, participants=self.participants, payments=payments
        )
        self.assertEqual(sent.message_id, 999)
        call_kwargs = bot.send_message.call_args[1]
        text = call_kwargs["text"]
        self.assertIn("✅ 60 грн", text)
        self.assertIn("🚫 не играл", text)
        self.assertIn("✅ Оплатили: <b>1</b>", text)
        self.assertIn("🚫 Не играли: <b>1</b>", text)

    async def test_send_game_message_calls_send_message_directly(self):
        bot = AsyncMock()
        mock_result = MagicMock(message_id=999)
        bot.send_message = AsyncMock(return_value=mock_result)

        sent = await send_game_message(bot, chat_id=-1001, game=self.game_with_loc, participants=self.participants)
        self.assertEqual(sent.message_id, 999)
        bot.send_message.assert_called_once()
        call_kwargs = bot.send_message.call_args[1]
        self.assertEqual(call_kwargs["chat_id"], -1001)
        self.assertIn("Пед. Универ", call_kwargs["text"])

    async def test_send_game_message_via_message_answer(self):
        bot = AsyncMock()
        msg_obj = AsyncMock()
        msg_obj.answer = AsyncMock(return_value=MagicMock(message_id=888))

        sent = await send_game_message(
            bot, chat_id=-1001, game=self.game_with_loc, participants=self.participants, message=msg_obj
        )
        self.assertEqual(sent.message_id, 888)
        msg_obj.answer.assert_called_once()
        self.assertIn("Пед. Универ", msg_obj.answer.call_args[1]["text"])

    async def test_send_game_message_without_location_calls_send_message_directly(self):
        bot = AsyncMock()
        bot.send_message = AsyncMock(return_value=MagicMock(message_id=777))

        sent = await send_game_message(bot, chat_id=-1001, game=self.game_without_loc, participants=self.participants)
        self.assertEqual(sent.message_id, 777)
        bot.send_message.assert_called_once()

    async def test_edit_game_message_calls_edit_message_text(self):
        bot = AsyncMock()
        mock_result = MagicMock(message_id=101)
        bot.edit_message_text = AsyncMock(return_value=mock_result)

        edited = await edit_game_message(bot, chat_id=-1001, message_id=101, game=self.game_with_loc, participants=self.participants)
        self.assertEqual(edited.message_id, 101)
        bot.edit_message_text.assert_called_once()
        call_kwargs = bot.edit_message_text.call_args[1]
        self.assertEqual(call_kwargs["chat_id"], -1001)
        self.assertEqual(call_kwargs["message_id"], 101)
        self.assertIn("Пед. Универ", call_kwargs["text"])

    async def test_edit_game_message_not_modified_returns_true(self):
        bot = AsyncMock()
        bot.edit_message_text = AsyncMock(
            side_effect=TelegramBadRequest(method=MagicMock(), message="Bad Request: message is not modified")
        )

        res = await edit_game_message(bot, chat_id=-1001, message_id=102, game=self.game_with_loc, participants=self.participants)
        self.assertTrue(res)
