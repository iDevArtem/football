from datetime import datetime, timezone
from bson import ObjectId

from app.services.render import (
    format_collected_summary,
    format_game_message,
    format_game_roster,
    format_game_payment_message,
)


def test_format_collected_summary_all_cases():
    assert format_collected_summary(0, 0) == "0 грн"
    assert format_collected_summary(480, 0) == "💳 480 грн"
    assert format_collected_summary(0, 240) == "💸 240 грн"
    assert format_collected_summary(480, 240) == "💳 480 + 💸 240 = 720 грн"
    assert format_collected_summary(0, 0, other_total=120) == "120 грн"
    assert format_collected_summary(60, 0, other_total=60) == "💳 60 + ✅ 60 = 120 грн"


def test_render_payment_collection_card_layout_and_declined_position():
    p1, p2, p3, p4, p5 = ObjectId(), ObjectId(), ObjectId(), ObjectId(), ObjectId()
    game = {
        "_id": ObjectId(),
        "title": "Футбол 5х5",
        "status": "payment_collection",
        "start_at": datetime(2026, 11, 6, 19, 0, tzinfo=timezone.utc),
        "duration_minutes": 90,
        "hourly_rate": 600,
        "total_cost": 900,
        "price": 60,
        "max_players": 15,
        "payment_details": {"card_number": "4441 1111 2222 3333", "recipient": "Иван И."},
    }
    participants = [
        {"_id": p1, "display_name": "Иван", "status": "confirmed", "type": "player"},
        {"_id": p2, "display_name": "Пётр", "status": "confirmed", "type": "player"},
        {"_id": p3, "display_name": "Саша", "status": "confirmed", "type": "friend"},
        {"_id": p4, "display_name": "Олег", "status": "confirmed", "type": "player"},
        {"_id": p5, "display_name": "Дима", "status": "declined", "type": "player"},
    ]
    payments = [
        {"participant_id": p1, "status": "paid", "payment_method": "card", "amount": 60},
        {"participant_id": p2, "status": "paid", "payment_method": "cash", "amount": 60},
        {"participant_id": p3, "status": "pending", "payment_method": None, "amount": 60},
        {"participant_id": p4, "status": "not_played", "payment_method": None, "amount": 0},
    ]

    msg = format_game_message(game, participants, payments)
    assert "💰 Аренда поля: <b>900 грн</b> — по <b>60 грн</b> с игрока" in msg
    assert "🟡 Резерв: <b>0</b>\n❌ Отказались: <b>1</b>" in msg
    assert msg.count("Отказались") == 1
    assert "• Иван — <b>💳 60 грн</b>" in msg
    assert "• Пётр — <b>💸 60 грн</b>" in msg
    assert "👥 Саша — <b>❌ не оплатил</b>" in msg
    assert "• Олег — <b>🚫 не играл</b>" in msg
    assert "💰 Собрано: <b>💳 60 + 💸 60 = 120 грн</b>" in msg
    assert "✅ Оплатили: <b>2</b>" in msg
    assert "🚫 Не играли: <b>1</b>" in msg
    assert "❌ Не оплатили: <b>1</b>" in msg
    assert "💰 К оплате: <b>60 грн</b> с игрока\n💳 Карта: <code>4441 1111 2222 3333</code> (Иван И.)" in msg
    assert "«💳 Карта» или «💸 Наличка»" in msg


def test_render_legacy_paid_without_method_and_closed_status():
    p1 = ObjectId()
    game = {
        "_id": ObjectId(),
        "title": "Футбол",
        "status": "closed",
        "start_at": datetime(2026, 11, 6, 19, 0, tzinfo=timezone.utc),
        "duration_minutes": 90,
        "hourly_rate": 600,
        "total_cost": 900,
        "price": 60,
        "max_players": 15,
    }
    participants = [{"_id": p1, "display_name": "Иван", "status": "confirmed", "type": "player"}]
    payments = [{"participant_id": p1, "status": "paid", "amount": 60}]

    roster = format_game_roster(game, participants, payments)
    assert "• Иван — <b>✅ 60 грн</b>" in roster
    assert "💰 Собрано: <b>60 грн</b>" in roster
    assert "✅ Сбор оплат завершён. Всем спасибо за игру!" in roster


def test_render_declined_under_reserve_for_open_registration():
    p1, p2 = ObjectId(), ObjectId()
    game = {
        "_id": ObjectId(),
        "title": "Футбол",
        "status": "registration_open",
        "start_at": datetime(2026, 11, 6, 19, 0, tzinfo=timezone.utc),
        "max_players": 15,
    }
    participants = [
        {"_id": p1, "display_name": "Иван", "status": "confirmed", "type": "player"},
        {"_id": p2, "display_name": "Дима", "status": "declined", "type": "player"},
    ]
    roster = format_game_roster(game, participants)
    assert "🟡 Резерв: <b>0</b>\n❌ Отказались: <b>1</b>" in roster
    assert roster.count("Отказались") == 1


def test_format_game_payment_message_updated_copy():
    game = {"title": "Футбол", "price": 60}
    text = format_game_payment_message(game, [], [])
    assert "не играли" not in text.lower() or "🚫 Не играли" in text
    assert "указать, что вы не играли" not in text
    assert "«💳 Карта» или «💸 Наличка»" in text


def test_public_game_telegram_cards_link_to_personal_payments():
    from app.services.render import format_game_payment_message, format_payments_message

    game = {"_id": ObjectId(), "is_public": True, "status": "payment_collection",
            "title": "Футбол", "price": 65, "total_cost": 130, "start_at": datetime.now(timezone.utc),
            "payment_details": {"card_number": "123456789", "recipient": "Recipient"}}
    participant = {"_id": ObjectId(), "status": "confirmed", "display_name": "Payer"}
    payment = {"participant_id": participant["_id"], "participant": participant,
               "status": "paid", "amount": 65, "payment_method": "cash"}
    for state in ("payment_collection", "closed"):
        game["status"] = state
        for text in (
            format_game_message(game, [participant], [payment]),
            format_game_payment_message(game, [participant], [payment]),
            format_payments_message(game, [payment]),
        ):
            assert str(game["_id"]) in text and "Открыть встречу" in text
            assert not any(field in text for field in ("123456789", "Recipient", "Payer", "💸"))
