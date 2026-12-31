from datetime import UTC, datetime
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import urlparse

import pytest
from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendPhoto
from aiogram.types import InlineQueryResultPhoto
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from app.api.routers import media
from app.bot import cards
from app.config.settings import Settings
from app.repositories.games import _sanitize_location
from app.services import game_photo
from app.services.lime import render_jpeg
from app.services.render import _caption_units, photo_caption
from app.services.rich_message import edit_game_message, send_game_message


def match(**changes):
    return dict(
        {
            "_id": ObjectId(),
            "title": "Футбол в зале",
            "start_at": datetime(2030, 1, 20, 17, tzinfo=UTC),
            "status": "registration_open",
            "max_players": 15,
            "players_per_team": 5,
            "teams_count": 3,
            "hourly_rate": 1000,
            "duration_minutes": 90,
            "city": "Кропивницкий",
            "location": {
                "title": "Енерго-спорт",
                "setting": "Зал",
                "hint": "вход со двора",
                "address": "Садовая, 12",
            },
        },
        **changes,
    )


def roster(count=15, reserve=5):
    return [
        {
            "type": "player",
            "user_id": ObjectId(),
            "display_name": f"Имя {i} <&>",
            "status": "confirmed" if i < count else "reserve",
        }
        for i in range(count + reserve)
    ]


@pytest.fixture
def public_api(monkeypatch):
    settings = Settings(_env_file=None, public_api_url="https://api.example.com/", jwt_secret="z" * 40)
    monkeypatch.setattr(game_photo, "get_settings", lambda: settings)
    return settings


def test_location_additions_are_optional():
    loc = match()["location"]
    assert _sanitize_location(loc) == loc
    coords = dict(loc, latitude=49.0, longitude=32.0)
    assert _sanitize_location(coords) == coords
    assert _sanitize_location({"title": "Поле", "hint": " ", "setting": "other"}) == {
        "title": "Поле",
        "address": "",
    }


def test_roster_keeps_order_links_and_caption_budget():
    game = match()
    people = roster()
    people.append({"status": "declined", "display_name": "Не играет"})
    caption = photo_caption(game, people)
    assert caption.startswith("<b>Состав</b>\n1. Имя 0 &lt;&amp;&gt;")
    assert "15. Имя 14 &lt;&amp;&gt;\n<b>Резерв</b>\n1. Имя 15" in caption
    assert caption.endswith("5. Имя 19 &lt;&amp;&gt;\n\n3 команды по 5\nвход со двора")
    assert game["title"] not in caption
    many = roster(60, 15)
    for p in many:
        p.update(display_name="😀<&" * 25, telegram_username="person")
    large = photo_caption(game, many)
    assert _caption_units(large) <= 1024 and large.count("<a ") == large.count("</a>")
    assert "<b>Резерв</b>" in large and "… ещё" in large and "Весь состав" in large
    assert photo_caption(game, []) == "Пока никто не записался\n\n3 команды по 5\nвход со двора"
    assert photo_caption(match(teams_count=2, location=None), []) == "Пока никто не записался"


def test_signed_inline_endpoint_returns_only_snapshot_without_private_location(public_api, monkeypatch):
    game = match()
    url = game_photo.inline_photo_url(game, roster())
    path = urlparse(url).path
    assert path.endswith(".jpg") and "Садовая" not in url
    app = FastAPI()
    app.include_router(media.router, prefix="/media")
    get = AsyncMock(return_value=game)
    monkeypatch.setattr(media, "get_db", lambda: object())
    monkeypatch.setattr(game_photo.GameRepository, "get", get)
    client = TestClient(app)
    assert client.get(path.replace(".15.", ".10.")).status_code == 404
    get.assert_not_awaited()
    result = client.get(path)
    assert result.status_code == 200 and result.headers["content-type"] == "image/jpeg"
    assert Image.open(BytesIO(result.content)).width == 1200
    assert result.content == render_jpeg(
        {**game, "location": {"title": "Енерго-спорт", "setting": "Зал"}}, 15, 5
    )
    assert result.content != render_jpeg(game, 15, 5)
    game["is_public"] = True
    assert client.get(path).status_code == 404
    monkeypatch.setattr(game_photo, "time", lambda: 9999999999)
    assert client.get(path).status_code == 404


@pytest.mark.asyncio
async def test_same_message_photo_on_publish_and_sync_for_both_chats(monkeypatch, public_api):
    game = match(messages=[{"chat_id": -11, "message_id": 18, "photo": True}], inline_messages=["shared"])
    people = roster()
    monkeypatch.setattr(
        cards.participant_store.ParticipantRepository, "list_by_game", AsyncMock(return_value=people)
    )
    monkeypatch.setattr(
        cards, "inline_identities", AsyncMock(return_value={people[2]["user_id"]: ("Юра & К", True)})
    )
    db = SimpleNamespace()
    bot = AsyncMock()
    result = await cards._build_inline_game_article(db, game)
    assert isinstance(result, InlineQueryResultPhoto)
    assert result.photo_url == result.thumbnail_url and result.photo_url.startswith(public_api.public_api_url)
    assert "Имя" not in result.caption and "3. <a " in result.caption and "Юра &amp; К" in result.caption
    assert "5. Игрок" in result.caption
    buttons = result.reply_markup.inline_keyboard[0]
    assert [b.text for b in buttons] == ["🟡 В резерв", "❌ Не буду"]
    assert ":reserve:" in buttons[0].callback_data
    image = await game_photo.group_photo(db, game, people)
    await send_game_message(bot, -11, game, people, reply_markup=result.reply_markup, photo=image)
    bot.send_photo.assert_awaited_once()
    assert bot.send_photo.await_args.kwargs["caption"] == photo_caption(game, people)
    bot.send_message.assert_not_awaited()
    people.pop()
    await cards.deliver_game_message(bot, db, game)
    assert bot.edit_message_media.await_count == 2
    group, inline = [c.kwargs for c in bot.edit_message_media.await_args_list]
    assert (group["chat_id"], group["message_id"]) == (-11, 18)
    assert group["media"].media.data != image and "Имя 18" in group["media"].caption
    assert inline["inline_message_id"] == "shared" and inline["media"].media != result.photo_url
    assert (
        "Имя" not in inline["media"].caption and "5. Игрок" not in inline["media"].caption.split("Резерв")[1]
    )
    assert inline["reply_markup"] == group["reply_markup"]
    bot.edit_message_text.assert_not_awaited()
    game.update(status="payment_collection", is_public=True)
    monkeypatch.setattr(cards.payment_store.PaymentRepository, "list_by_game", AsyncMock(return_value=[]))
    await cards.deliver_game_message(bot, db, game)
    for call in bot.edit_message_media.await_args_list[-2:]:
        assert "Имя" not in call.kwargs["media"].caption
        assert "Открыть встречу" in call.kwargs["media"].caption
        assert ":card" in call.kwargs["reply_markup"].inline_keyboard[0][0].callback_data


def test_training_free_flexible_and_large_teams():
    g = match(
        kind="training",
        coach="Антон",
        program="Разминка, пасы, прессинг",
        teams_count=None,
        players_per_team=None,
        flexible_capacity=True,
        hourly_rate=0,
        max_players=60,
    )
    assert render_jpeg(g, 0, 0) != render_jpeg(g, 6, 0)
    assert render_jpeg(g, 6, 0) == render_jpeg({**g, "coach": "", "program": ""}, 6, 0)
    assert "Тренер · Антон\nРазминка, пасы, прессинг" in photo_caption(g, roster(6, 0))
    for size in (2, 4, 6, 8, 11, 15):
        jpeg = render_jpeg(match(players_per_team=size, max_players=60, title="Я" * 120), 60, 7)
        assert len(jpeg) < 5_000_000 and Image.open(BytesIO(jpeg)).height < 1600


@pytest.mark.asyncio
async def test_group_photo_rejected_keeps_one_post():
    bot = AsyncMock()
    game = match()
    people = roster(3, 0)
    error = TelegramBadRequest(
        method=SendPhoto(chat_id=-1, photo="id"), message="Bad Request: not enough rights to send photos"
    )
    bot.send_photo.side_effect = error
    await send_game_message(bot, -1, game, people, photo=b"image")
    bot.send_message.assert_awaited_once()
    assert game["title"] in bot.send_message.await_args.kwargs["text"]
    bot.edit_message_media.side_effect = error
    await edit_game_message(bot, -1, 7, game, people, photo=b"image", is_photo=True)
    bot.edit_message_caption.assert_awaited_once()
    assert bot.edit_message_caption.await_args.kwargs["message_id"] == 7
    assert bot.edit_message_caption.await_args.kwargs["caption"] == photo_caption(game, people)
    bot.send_message.assert_awaited_once()


@pytest.mark.asyncio
async def test_inline_without_registration_buttons_stays_editable(public_api, monkeypatch):
    game = match(status="registration_closed")
    monkeypatch.setattr(
        cards.participant_store.ParticipantRepository, "list_by_game", AsyncMock(return_value=[])
    )
    monkeypatch.setattr(cards, "inline_identities", AsyncMock(return_value={}))
    result = await cards._build_inline_game_article(SimpleNamespace(), game)
    assert str(game["_id"]) in result.reply_markup.inline_keyboard[0][0].url
    game.update(status="game_started", live_card={"state": "running"})
    caption = photo_caption(game, roster())
    assert "LIVE · Идёт матч" in caption and "Открыть встречу" in caption
    assert "Имя" not in caption


def test_past_or_suppressed_friend_invitation_is_hidden():
    game = match()
    plain = photo_caption(game, roster(2, 0))
    game.update(friends_allowed_after=datetime(2020, 1, 1, tzinfo=UTC))
    assert photo_caption(game, roster(2, 0)) == plain
    game.update(friends_allowed_after=datetime(2099, 1, 1, tzinfo=UTC), friends_auto_open_suppressed=True)
    assert photo_caption(game, roster(2, 0)) == plain
    game.update(friends_auto_open_suppressed=False)
    assert "Запись друзей с " in photo_caption(game, roster(2, 0))


@pytest.mark.parametrize("dark", [True, False])
def test_compact_poster_keeps_notes_with_roster(dark):
    game = match(teams_count=2, target_players=10, friends_allowed=True)
    people = roster(8, 1)
    photo = render_jpeg(game, 8, 1, dark=dark)
    assert Image.open(BytesIO(photo)).size == (1200, 970)
    assert render_jpeg(dict(game, friends_allowed=False), 8, 1, dark=dark) == photo
    assert render_jpeg(dict(game, title="Другой матч"), 8, 1, dark=dark) != photo
    assert render_jpeg(dict(game, start_at=game["start_at"].replace(hour=13)), 8, 1, dark=dark) != photo
    assert render_jpeg(game, 8, 2, dark=dark) != photo
    caption = photo_caption(game, people)
    assert "<b>Резерв</b>" in caption and "Можно записать друзей" in caption
    assert "Минимум 10 · цена при 10 участниках" in caption
    assert "вход со двора" in caption and "вход со двора" not in photo_caption(game, people, identities={})
    game.update(is_public=True, coach="<Антон>", program="😀" * 800)
    public = photo_caption(game, people, identities={})
    assert "вход со двора" in public and "Тренер · &lt;Антон&gt;" in public
    assert "Весь состав и детали" in public and _caption_units(public) <= 1024
