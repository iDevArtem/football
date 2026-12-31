from datetime import datetime, timedelta, timezone
from decimal import Decimal
from html import escape, unescape
import re

from app.services.game_registration import GATHERING, CONFIRMED_STATUSES, REGISTRATION_CLOSED, REGISTRATION_OPEN
from app.services.game_money import estimated_share, free_game, parts as payment_parts

from app.footbolink import SPORT
from app.config.settings import get_settings
from app.utils.dates import to_local

GAME_KINDS = {"match": "Игра", "training": "Тренировка", "practice": "Тренировка", "pickup": "Игра"}


def game_format(game, count, *, clean=False):
    kind = game.get("kind", "match")
    if not game.get("team_format", kind == "match") or kind in ("practice", "training"):
        return GAME_KINDS.get(kind, "Игра")
    return dynamic_format_text(count, game.get("max_players", 15), clean=clean,
                               teams_count=game.get("teams_count"), players_per_team=game.get("players_per_team"))


TELEGRAM_MAX_MESSAGE_LENGTH = 4096


def game_id(game: dict) -> str:
    return str(game["_id"])


def status_text(status: str) -> str:
    return {
        "gathering": "Сбор игроков",
        "gathering_closed": "Сбор игроков · запись закрыта",
        "registration_open": "запись открыта",
        "friends_allowed": "друзья открыты",
        "registration_closed": "запись закрыта",
        "game_started": "игра началась ⚽",
        "payment_collection": "сбор оплат",
        "cancelled": "игра отменена",
        "closed": "закрыта",
        "full": "состав набран",
        "finished": "игра завершена 🏁",
    }.get(status, status)


def _format_dt(value) -> str:
    if not value:
        return "не задано"
    local_dt = to_local(value, get_settings().default_timezone)
    return local_dt.strftime("%d.%m.%Y %H:%M")


def _plural_teams(n: int) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return "команда"
    if 2 <= n % 10 <= 4 and not (12 <= n % 100 <= 14):
        return "команды"
    return "команд"


def dynamic_format_text(
    confirmed_count: int,
    max_players: int = 15,
    clean: bool = False,
    teams_count: int | None = None,
    players_per_team: int | None = None,
) -> str:
    has_format = (
        isinstance(teams_count, int)
        and not isinstance(teams_count, bool)
        and isinstance(players_per_team, int)
        and not isinstance(players_per_team, bool)
        and teams_count >= 2
        and players_per_team >= 2
        and max_players >= 2 * players_per_team
    )

    if has_format:
        t = teams_count
        p = players_per_team
        fmt = f"{p}×{p}"
        two_teams = 2 * p

        if confirmed_count < two_teams:
            if clean:
                return f"⏳ Сбор состава {confirmed_count}/{max_players} · {fmt}"
            return f"⏳ Сбор состава (нужно от {two_teams} чел для {fmt})"

        if confirmed_count >= max_players:
            if max_players == t * p:
                if clean:
                    return f"🔥 {t} {_plural_teams(t)} {fmt}"
                if confirmed_count == max_players:
                    return f"🔥 {t} {_plural_teams(t)} {fmt} ({max_players} чел, открыт резерв)"
                return f"🔥 {t} {_plural_teams(t)} {fmt} (основа {max_players}, резерв {confirmed_count - max_players})"

            full_teams = max_players // p
            extra = max_players % p
            if extra == 0:
                if clean:
                    return f"🔥 {full_teams} {_plural_teams(full_teams)} {fmt}"
                if confirmed_count == max_players:
                    return f"🔥 {full_teams} {_plural_teams(full_teams)} {fmt} ({max_players} чел, открыт резерв)"
                return f"🔥 {full_teams} {_plural_teams(full_teams)} {fmt} (основа {max_players}, резерв {confirmed_count - max_players})"

            if clean:
                return f"🔥 {full_teams} {_plural_teams(full_teams)} {fmt} с заменами"
            if confirmed_count == max_players:
                return f"🔥 {full_teams} {_plural_teams(full_teams)} {fmt} (+{extra} на замену, открыт резерв)"
            return f"🔥 {full_teams} {_plural_teams(full_teams)} {fmt} (+{extra} на замену, резерв {confirmed_count - max_players})"

        full_teams = confirmed_count // p
        rem = confirmed_count % p
        if rem == 0:
            if clean:
                return f"⚽ {full_teams} {_plural_teams(full_teams)} {fmt}"
            return f"⚽ {full_teams} {_plural_teams(full_teams)} {fmt} ({confirmed_count} чел)"

        if (
            t >= full_teams + 1
            and (full_teams + 1) * p <= max_players
            and confirmed_count >= (full_teams + 1) * p - 2
        ):
            next_teams = full_teams + 1
            if clean:
                return f"⚽ {next_teams} {_plural_teams(next_teams)} с ротацией"
            return f"⚽ {next_teams} {_plural_teams(next_teams)} ({confirmed_count} чел, с ротацией/заменами)"

        if clean:
            return f"⚽ {full_teams} {_plural_teams(full_teams)} {fmt} с заменами"
        return f"⚽ {full_teams} {_plural_teams(full_teams)} {fmt} (+{rem} на замену)"

    if clean:
        if confirmed_count < max_players:
            return f"⏳ Сбор состава {confirmed_count}/{max_players}"
        return "🔥 Состав набран"

    if confirmed_count < max_players:
        return f"⏳ Сбор состава ({confirmed_count}/{max_players})"
    if confirmed_count == max_players:
        return f"🔥 Состав набран ({max_players} чел, открыт резерв)"
    return f"🔥 Состав набран ({max_players} чел, резерв {confirmed_count - max_players})"


def format_game_header(game: dict, confirmed_count: int) -> str:
    status = game.get("status", "registration_open")
    start_at = to_local(game["start_at"], get_settings().default_timezone)
    date_text = start_at.strftime("%d.%m.%Y")
    time_text = start_at.strftime("%H:%M")

    prefix = "❌ " if status == "cancelled" else ("🏁 " if status in ("finished", "closed") else "⚽ ")
    lines = [
        f"{prefix}<b>{escape(game['title'])}</b>",
        "",
        f"📌 Статус: <b>{escape(status_text(status))}</b>",
    ]
    if status in GATHERING:
        lines.append("Ждём подтверждения организатора")
    elif game.get("confirmed_at") and status in CONFIRMED_STATUSES:
        lines.insert(1, "✅ " + GAME_KINDS[game.get("kind", "match")] + " подтверждена")
    if status == "cancelled" and game.get("cancel_reason"):
        lines.append(f"⚠️ Причина: <b>{escape(game['cancel_reason'])}</b>")

    max_players = game.get("max_players", 15)
    hourly_rate = game.get("hourly_rate", 600)
    duration_min = game.get("duration_minutes", 90)

    clean_format = game_format(game, confirmed_count, clean=True)

    lines += [
        f"📅 Дата: <b>{date_text}</b>",
        f"⏰ Время: <b>{time_text}</b>",
        f"⏱️ Длительность: <b>{duration_min} мин</b>",
        f"🎮 Формат: <b>{clean_format}</b>",
    ]

    if game.get("score") and status in ("finished", "payment_collection", "closed"):
        lines.append(f"Счёт · <b>{game['score'][0]}:{game['score'][1]}</b>")
    if game.get("coach"):
        lines.append("Тренер · " + escape(game["coach"]))
    target = game.get("target_players")
    if target and status in (*GATHERING, *CONFIRMED_STATUSES):
        left = target - confirmed_count
        ready = "Группа набрана" if game.get("kind") in ("training", "practice") else "Можно играть"
        if status in GATHERING:
            ready = "Состав набран"
        lines.append(f"Нужно ещё {left} · записались {confirmed_count}" if left > 0 else f"{ready} · собрались {confirmed_count}")
    if game.get("program"):
        lines.append("📋 " + escape(game["program"]))
    if game.get("flexible_capacity"):
        lines.append(f"Открытый набор до {max_players} человек")

    if game.get("price_pending") or game.get("fixed_fee"):
        lines.append(_signup_cost(game))
    elif status in ("payment_collection", "closed") and (game.get("price") or game.get("total_cost")):
        total_cost = game.get("total_cost") or round((duration_min / 60) * hourly_rate)
        price_per_player = game.get("price", 0)
        lines.append(f"💰 Аренда поля: <b>{total_cost} грн</b> — по <b>{price_per_player} грн</b> с игрока")
    else:
        if hourly_rate:
            if target:
                lines.append(f"≈ {estimated_share(game)} грн с игрока при составе {target}")
            event = "тренировки" if game.get("kind") in ("training", "practice") else "игры"
            timing = ("до " if game.get("payment_timing") == "before" else "после ") + event
            lines.append(f"💰 Аренда поля: <b>{hourly_rate} грн/час</b> · оплата {timing}")
        else:
            lines.append("Бесплатно")

    return "\n".join(lines).strip()


def format_game_location_fallback(game: dict) -> str | None:
    loc = game.get("location")
    if not loc or not (loc.get("title") or loc.get("latitude") is not None):
        return None
    title_str = escape(loc.get("title") or "Футбольное поле")
    addr_str = escape(loc.get("address") or "")
    has_coords = loc.get("latitude") is not None and loc.get("longitude") is not None
    map_url = f"https://maps.google.com/?q={loc['latitude']},{loc['longitude']}" if has_coords else None

    quote_parts = [f"📍 <b>{title_str}</b>"]
    if addr_str:
        quote_parts.append(f"📮 {addr_str}")
    if map_url:
        quote_parts.append(f"🚗 <a href=\"{map_url}\">Google Maps</a>")
    return f"🗺 <b>Локация и навигация:</b>\n<blockquote>{chr(10).join(quote_parts)}</blockquote>"


def format_collected_summary(card_total: int, cash_total: int, other_total: int = 0) -> str:
    total = card_total + cash_total + other_total
    if total == 0:
        return "0 грн"
    if other_total == 0:
        if card_total > 0 and cash_total > 0:
            return f"💳 {card_total} + 💸 {cash_total} = {total} грн"
        if card_total > 0:
            return f"💳 {card_total} грн"
        return f"💸 {cash_total} грн"
    parts = []
    if card_total > 0:
        parts.append(f"💳 {card_total}")
    if cash_total > 0:
        parts.append(f"💸 {cash_total}")
    if parts:
        parts.append(f"✅ {other_total}")
        return f"{' + '.join(parts)} = {total} грн"
    return f"{total} грн"


def collected_for(records, fallback_price):
    totals = {"card": 0, "cash": 0, "other": 0}
    for record in records:
        if not record or record.get("status") == "not_played":
            continue
        for method, value in payment_parts(record, fallback_price).items():
            totals[method] += value
    return format_collected_summary(*(Decimal(totals[k]) / 100 for k in ("card", "cash", "other")))


def _format_payment_entry(payment: dict | None, default_status: str, fallback_price: int) -> tuple[str, str, int, str | None]:
    payment_status = payment.get("status") if payment else default_status
    if payment_status == "paid":
        amount = payment.get("amount") if (payment and payment.get("amount") is not None) else fallback_price
        method = payment.get("payment_method") if payment else None
        if method == "card":
            return f"💳 {amount} грн", "paid", amount, "card"
        if method == "cash":
            return f"💸 {amount} грн", "paid", amount, "cash"
        return f"✅ {amount} грн", "paid", amount, None
    if payment_status == "not_played":
        return "🚫 не играл", "not_played", 0, None
    if payment and payment.get("settlement") and sum(payment_parts(payment).values()) > 0:
        return "◐ частично", "pending", 0, None
    return "❌ не оплатил", "pending", 0, None


def _format_participant_name(participant: dict) -> str:
    """Format participant display name safely for both Telegram and web-only players."""
    raw_name = (participant.get("display_name") or "").strip()
    if not raw_name:
        full = " ".join(
            part for part in (participant.get("first_name"), participant.get("last_name")) if part
        ).strip()
        raw_name = full or (
            f"@{participant['telegram_username'].lstrip('@')}"
            if participant.get("telegram_username")
            else "Игрок"
        )
    escaped_name = escape(raw_name)
    handle = (participant.get("telegram_username") or "").strip().lstrip("@")
    if handle and all(c.isalnum() or c == "_" for c in handle):
        return f'<a href="https://t.me/{handle}">{escaped_name}</a>'
    return escaped_name


def _show_live_card(game: dict) -> bool:
    return bool(game.get("live_card")) and (game.get("live") or {}).get("sport_code", SPORT) == SPORT


def game_url(game: dict) -> str:
    settings = get_settings()
    bot = settings.bot_username.lstrip("@")
    if bot:
        return f"https://t.me/{bot}?startapp=game_{game['_id']}"
    return f"{settings.webapp_url.rstrip('/')}/app?game_id={game['_id']}"


def _game_link(game: dict, label: str = "Открыть встречу") -> str:
    return f'<a href="{escape(game_url(game))}">{escape(label)}</a>'


def _live_card(game: dict) -> str:
    card = game["live_card"]
    state = card["state"]
    if state == "aborted":
        return "Протокол LIVE отменён."
    label = {"draft": "Подготовка", "ready": "Команды готовы", "running": "Идёт матч",
             "paused": "Пауза", "break_time": "Перерыв", "review": "Проверка итога", "final": "Итоги"}[state]
    lines = [f"<b>LIVE · {label}</b>"]
    if state == "final":
        lines.append(f"Матчей сыграно — {card['count']}")
        for row in card["table"]:
            name = escape(card["teams"][row["id"]])
            lines.append(f"{row['place']}. {name} · {row['goals']}:{row['against']} · {row['points']} очк.")
    lines.append(_game_link(game))
    return "\n".join(lines)


def _public_summary(game: dict) -> str | None:
    if _show_live_card(game):
        return _live_card(game)
    if game.get("is_public") and game.get("status") in ("payment_collection", "closed"):
        return _game_link(game)
    return None


def format_game_roster(game: dict, participants: list[dict], payments: list[dict] | None = None) -> str:
    public_card = _public_summary(game)
    if public_card:
        return public_card
    status = game.get("status", "registration_open")
    max_players = game.get("max_players", 15)
    fallback_price = game.get("price", 0)

    confirmed = [p for p in participants if p["status"] == "confirmed"]
    reserve = [p for p in participants if p["status"] == "reserve"]
    declined = [p for p in participants if p["status"] == "declined"]

    payment_by_participant_id = {}
    if payments:
        payment_by_participant_id = {str(p["participant_id"]): p for p in payments}

    lines = [
        f"👥 Основной состав: <b>{len(confirmed)} / {max_players}</b>",
        f"🟡 Резерв: <b>{len(reserve)}</b>",
    ]
    if declined:
        lines.append(f"❌ Отказались: <b>{len(declined)}</b>")
    lines.append("")

    show_payments = status == "payment_collection" or (
        status == "closed" and (payments or game.get("collection") or not free_game(game))
    )
    if show_payments:
        paid_count = 0
        not_played_count = 0
        pending_count = 0
        lines.append("<b>Основной состав и оплата:</b>")
        if confirmed:
            for index, participant in enumerate(confirmed, 1):
                mark = "👥" if participant.get("type") in ("friend", "guest") else "•"
                payment = payment_by_participant_id.get(str(participant["_id"]))
                pay_mark, pay_status, amount, method = _format_payment_entry(payment, "pending", fallback_price)
                if pay_status == "paid":
                    paid_count += 1
                elif pay_status == "not_played":
                    not_played_count += 1
                else:
                    pending_count += 1
                lines.append(f"{index}. {mark} {_format_participant_name(participant)} — <b>{pay_mark}</b>")
        else:
            lines.append("—")

        if reserve:
            lines.append("")
            lines.append("<b>Резерв:</b>")
            for index, participant in enumerate(reserve, 1):
                mark = "👥" if participant.get("type") in ("friend", "guest") else "•"
                payment = payment_by_participant_id.get(str(participant["_id"]))
                pay_mark, pay_status, amount, method = _format_payment_entry(payment, "not_played", fallback_price)
                if pay_status == "paid":
                    paid_count += 1
                elif pay_status == "not_played":
                    not_played_count += 1
                else:
                    pending_count += 1
                lines.append(f"{index}. {mark} {_format_participant_name(participant)} — <b>{pay_mark}</b>")

        collected_str = collected_for(
            (payment_by_participant_id.get(str(p["_id"])) for p in confirmed + reserve), fallback_price
        )
        lines += [
            "",
            f"💰 Собрано: <b>{collected_str}</b>",
            f"✅ Оплатили: <b>{paid_count}</b>",
            f"🚫 Не играли: <b>{not_played_count}</b>",
            f"❌ Не оплатили: <b>{pending_count}</b>",
            "",
        ]

        if status == "payment_collection":
            pay_details = game.get("payment_details") or {}
            card_number = pay_details.get("card_number")
            recipient = pay_details.get("recipient")
            pay_block = [f"💰 К оплате: <b>{fallback_price} грн</b> с игрока"]
            if card_number:
                recipient_str = f" ({escape(recipient)})" if recipient else ""
                pay_block.append(
                    f"💳 Карта: <code>{escape(card_number)}</code>{recipient_str}\n(нажмите на номер, чтобы скопировать)"
                )
            lines.append("\n".join(pay_block))
            lines.append("")
    elif confirmed:
        lines.append("<b>Основной состав:</b>")
        for index, p in enumerate(confirmed, 1):
            mark = "👥" if p.get("type") in ("friend", "guest") else "•"
            lines.append(f"{index}. {mark} {_format_participant_name(p)}")
        lines.append("")

    if not show_payments and reserve:
        lines.append("<b>Резерв:</b>")
        for index, p in enumerate(reserve, 1):
            mark = "👥" if p.get("type") in ("friend", "guest") else "•"
            lines.append(f"{index}. {mark} {_format_participant_name(p)}")
        lines.append("")

    if status == "game_started":
        lines.append("⚽ Игра началась! Запись и отмены заблокированы.")
    elif status == "finished":
        if game.get("finish_note"):
            lines.append(f"🏁 <b>Итоги матча:</b>\n{escape(str(game['finish_note']).strip())}")
        else:
            lines.append("🏁 Игра завершена.")
    elif status == "payment_collection":
        if game.get("finish_note"):
            lines.append(f"🏁 <b>Итоги матча:</b>\n{escape(str(game['finish_note']).strip())}\n")
        lines.append("Выберите способ оплаты ниже — «💳 Карта» или «💸 Наличка». Повторное нажатие отменяет отметку.")
    elif status == "closed":
        if game.get("finish_note"):
            lines.append(f"🏁 <b>Итоги матча:</b>\n{escape(str(game['finish_note']).strip())}\n")
        lines.append("✅ Сбор оплат завершён. Всем спасибо за игру!" if show_payments else "✅ Игра завершена.")
    elif status == "cancelled":
        lines.append("Игра отменена. Кнопки записи отключены.")
    elif status in REGISTRATION_CLOSED:
        lines.append("Запись закрыта админом.")

    return "\n".join(lines).strip()


def _truncate_finish_note(note: str, max_chars: int = 800) -> str:
    text = str(note).strip()
    if len(text) <= max_chars:
        return text
    return text[: max_chars - 1].rstrip() + "…"


def _fit_telegram_html(text: str, max_length: int = TELEGRAM_MAX_MESSAGE_LENGTH) -> str:
    """Safely trim HTML text line-by-line so tags are never split mid-element."""
    if len(text) <= max_length:
        return text
    lines = text.splitlines()
    kept: list[str] = []
    suffix = "\n…"
    budget = max_length - len(suffix)
    used = 0
    for line in lines:
        extra = len(line) + (1 if kept else 0)
        if used + extra > budget:
            break
        kept.append(line)
        used += extra
    if kept:
        return "\n".join(kept) + suffix
    return escape(text[: max_length - 1]) + "…"


def format_game_caption(game: dict, participants: list[dict], payments: list[dict] | None = None, max_length: int = 1024) -> str:
    full = format_game_message(game, participants, payments)
    if len(full) <= max_length:
        return full

    # For finished games or long rosters, compact the reserve/declined
    confirmed = [p for p in participants if p.get("status") == "confirmed"]
    compact_text = format_game_message(game, confirmed, payments)
    if len(compact_text) <= max_length:
        return compact_text

    return _fit_telegram_html(compact_text, max_length=max_length)


_WEEKDAYS = ("Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс")
_MONTHS = ("января", "февраля", "марта", "апреля", "мая", "июня",
           "июля", "августа", "сентября", "октября", "ноября", "декабря")


def _signup_time(game: dict) -> str:
    start = to_local(game["start_at"], get_settings().default_timezone)
    duration = timedelta(minutes=game.get("duration_minutes", 90))
    end = (start.astimezone(timezone.utc) + duration).astimezone(start.tzinfo)
    date = f"{_WEEKDAYS[start.weekday()]}, {start.day} {_MONTHS[start.month - 1]}"
    until = end.strftime("%H:%M" if start.date() == end.date() else "%d.%m %H:%M")
    return f"📅 {date} · {start:%H:%M}–{until}"


def _signup_location(game: dict, *, inline: bool) -> str:
    location = game.get("location") or {}
    title = location.get("title") or ("Площадка" if location else "Площадка уточняется")
    place = " · ".join(filter(None, (game.get("city"), title)))
    lat, lng = location.get("latitude"), location.get("longitude")
    # Never add private coordinates or a street address to a forwarded inline card.
    if lat is not None and lng is not None and (not inline or game.get("is_public")):
        return f'📍 <a href="https://maps.google.com/?q={lat},{lng}">{escape(place)}</a>'
    if location.get("address") or lat is not None:
        return "📍 " + _game_link(game, place)
    return "📍 " + escape(place)


def _signup_cost(game: dict) -> str:
    if game.get("price_pending"):
        return "💰 Цену уточним"
    rate = game.get("hourly_rate", 600)
    if not rate and not game.get("price"):
        return "💰 Бесплатно"
    event = "тренировки" if game.get("kind") in ("training", "practice") else "игры"
    timing = "до" if game.get("payment_timing") == "before" else "после"
    price = f"{rate} грн/час" if rate else f"{game['price']} грн с игрока"
    if rate and game.get("target_players"):
        basis = "при полном составе" if game["target_players"] == game["max_players"] else "при целевом составе"
        price += f" · ≈ {estimated_share(game)} грн с игрока {basis}"
    return f"💰 {price} · оплата {timing} {event}"


def _signup_name(person, identities):
    if identities is None:
        return _format_participant_name(person)
    uid = person.get("user_id") if person.get("type") == "player" else None
    raw_name, linked = identities.get(uid, ("Игрок", False))
    name = escape(raw_name)
    if linked:
        url = f"{get_settings().webapp_url.rstrip('/')}/cabinet/players/{uid}"
        return f'<a href="{escape(url)}">{name}</a>'
    return name


def _caption_units(html):
    return len(unescape(re.sub(r"<[^>]*>", "", html)).encode("utf-16-le")) // 2


def _photo_notes(game, *, inline):
    """Extra conditions belong with the roster, outside the fixed poster layout."""
    settings = get_settings()
    start = to_local(game.get("start_at"), settings.default_timezone)
    if start:
        end = start.astimezone(timezone.utc) + timedelta(minutes=game.get("duration_minutes", 90))
        if end.astimezone(start.tzinfo).date() != start.date():
            yield "Окончание на следующий день"
    if game["status"] in GATHERING:
        yield "Ждём подтверждения организатора"
    teams, size = game.get("teams_count") or 0, game.get("players_per_team")
    if teams > 2 and size and game.get("team_format", game.get("kind", "match") == "match"):
        yield f"{teams} {_plural_teams(teams)} по {size}"
    goal = game.get("target_players")
    flexible = game.get("flexible_capacity")
    if goal and (goal < game.get("max_players", 15) or flexible):
        note = f"Минимум {goal}" + (" · можно больше" if flexible else "")
        if game.get("hourly_rate") and not game.get("price") and not game.get("price_pending"):
            note += f" · цена при {goal} участниках"
        yield note
    if game["status"] in REGISTRATION_OPEN and settings.max_friends_per_game:
        if game.get("friends_allowed"):
            yield "Можно записать друзей"
        elif game.get("friends_allowed_after") and not game.get("friends_auto_open_suppressed"):
            when = to_local(game["friends_allowed_after"], settings.default_timezone)
            if when > datetime.now(timezone.utc):
                yield f"Запись друзей с {when:%d.%m в %H:%M}"
    hint = (game.get("location") or {}).get("hint")
    if hint and (not inline or game.get("is_public")):
        yield hint
    if game.get("coach"):
        yield "Тренер · " + game["coach"]
    if game.get("program"):
        yield game["program"]


def photo_caption(game, participants, payments=None, *, identities=None):
    """Keep both queues in order, budgeting visible characters, never splitting an entity."""
    if identities is None and _show_live_card(game):
        live = _live_card(game)
        return live if _caption_units(live) <= 1024 else _game_link(game, "Открыть LIVE")
    if game["status"] not in (*GATHERING, *CONFIRMED_STATUSES) or _show_live_card(game):
        body = (inline_game_text(game, participants, identities) if identities is not None
                else format_game_message(game, participants, payments, group=True))
        if _caption_units(body) <= 1024:
            return body
        return _fit_telegram_html(body, 465) + "\n" + _game_link(game)
    main, bench = [], []
    for person in participants:
        status = person.get("status")
        if status in ("confirmed", "reserve"):
            queue = main if status == "confirmed" else bench
            queue.append(f"{len(queue)+1}. {_signup_name(person, identities)}")
    title = "<b>Состав</b>" if main else "Пока никто не записался"
    headers = [title, "<b>Резерв</b>" if bench else ""]
    # A link also keeps long training programmes and map directions accessible.
    more = len(game.get("title") or "") > 22
    loc = game.get("location") or {}
    more |= len(loc.get("title") or "") > 30 or len(loc.get("address") or "") > 45
    total = sum(_caption_units(row) + 1 for row in [*main, *bench])
    budget = 1024 - sum(_caption_units(h) + 1 for h in headers)
    notes = []
    # Allow a longer programme when both queues still fit.
    remaining = max(300, budget - total - 54)
    for value in _photo_notes(game, inline=identities is not None):
        note = escape(value)
        units = _caption_units(note) + 1
        if units <= remaining:
            notes.append(note)
            remaining -= units
        else:
            more = True
    budget -= sum(_caption_units(note) + 1 for note in notes)
    if more or total > budget:
        more = True
        budget -= 54
    lines = []
    for heading, rows in zip(headers, (main, bench)):
        if not heading:
            continue
        lines.append(heading)
        available = budget
        if rows is main and bench and total > budget:
            available -= min(260, sum(_caption_units(row)+1 for row in bench))
        for i, row in enumerate(rows):
            length = _caption_units(row) + 1
            if length > available - (18 if total > budget else 0):
                lines.append(f"… ещё {len(rows)-i}")
                budget -= 18
                more = True
                break
            lines.append(row)
            available -= length
            budget -= length
            total -= length
    if notes:
        lines.extend(["", *notes])
    if more:
        lines.append(_game_link(game, "Весь состав и детали ↗"))
    return "\n".join(lines)


def _signup_card(game: dict, participants: list[dict], *, identities: dict | None = None) -> str:
    """Direct groups use the roster. Inline publications receive only opted-in identities."""
    status = game["status"]
    kind = game.get("kind", "match")
    title = game["title"].strip()
    size = game.get("players_per_team")
    if kind in ("practice", "training"):
        if "трениров" not in title.casefold():
            title += " · Тренировка"
    elif size and game.get("team_format", kind == "match"):
        normalized = title.lower().replace(" ", "").replace("х", "×").replace("x", "×")
        if f"{size}×{size}" not in normalized:
            title += f" · {size}×{size}"
    lines = [f"⚽ <b>{escape(title)}</b>"]
    if status in GATHERING:
        lines.append("⏳ Ждём подтверждения организатора")
    elif game.get("confirmed_at"):
        lines.append(f"✅ {GAME_KINDS[kind]} подтверждена")
    if status in REGISTRATION_CLOSED:
        lines.append("🔒 Запись закрыта")
    lines.extend((_signup_time(game), _signup_location(game, inline=identities is not None), _signup_cost(game)))
    if game.get("coach"):
        lines.append("Тренер · " + escape(game["coach"]))
    if game.get("program"):
        lines.append("📋 " + escape(game["program"]))

    confirmed = [p for p in participants if p["status"] == "confirmed"]
    reserve = [p for p in participants if p["status"] == "reserve"]
    capacity = game.get("max_players", 15)
    target = game.get("target_players")
    heading = f"Состав · {len(confirmed)}"
    if not game.get("flexible_capacity"):
        heading += f" из {capacity}"
    if target and (target != capacity or game.get("flexible_capacity")):
        heading += f" · цель {target}"
    sections = [(heading, confirmed)]
    if reserve:
        sections.append(("Резерв", reserve))
    for label, players in sections:
        lines.extend(("", f"<b>{label}</b>"))
        for index, person in enumerate(players, 1):
            lines.append(f"{index}. {_signup_name(person, identities)}")
    return _fit_telegram_html("\n".join(lines))


def inline_game_text(game: dict, participants: list[dict], identities: dict) -> str:
    if game["status"] in (*GATHERING, *CONFIRMED_STATUSES):
        return _signup_card(game, participants, identities=identities or {})
    count = sum(p["status"] == "confirmed" for p in participants)
    reserve = sum(p["status"] == "reserve" for p in participants)
    venue = (game.get("location") or {}).get("title") or "Площадка уточняется"
    place = " · ".join(filter(None, (game.get("city"), venue)))
    lines = [format_game_header(game, count), "📍 " + escape(place),
             f"👥 <b>{count} / {game['max_players']}</b> · Резерв: {reserve}"]
    if game["status"] in ("game_started", "finished", "payment_collection", "closed"):
        lines.append(_game_link(game))
    return _fit_telegram_html("\n".join(lines))


def format_game_message(
    game: dict, participants: list[dict], payments: list[dict] | None = None, *, group: bool = False
) -> str:
    if group and game.get("status") in (*GATHERING, *CONFIRMED_STATUSES) and not _show_live_card(game):
        return _signup_card(game, participants)
    confirmed = [p for p in participants if p["status"] == "confirmed"]
    header = format_game_header(game, len(confirmed))
    loc_part = format_game_location_fallback(game)
    roster = format_game_roster(game, participants, payments)

    parts = [header]
    if loc_part:
        parts.append(loc_part)
    parts.append(roster)
    result = "\n\n".join(parts).strip()
    if len(result) > TELEGRAM_MAX_MESSAGE_LENGTH and game.get("finish_note"):
        trimmed_game = dict(game)
        trimmed_game["finish_note"] = _truncate_finish_note(game["finish_note"], max_chars=300)
        roster = format_game_roster(trimmed_game, participants, payments)
        parts[-1] = roster
        result = "\n\n".join(parts).strip()
    return _fit_telegram_html(result, max_length=TELEGRAM_MAX_MESSAGE_LENGTH)


def format_game_rich_blocks(game: dict, participants: list[dict], payments: list[dict] | None = None) -> list[dict] | None:
    loc = game.get("location")
    if not loc or loc.get("latitude") is None or loc.get("longitude") is None:
        return None

    confirmed = [p for p in participants if p["status"] == "confirmed"]
    header_parts = [format_game_header(game, len(confirmed))]
    title_str = escape(loc.get("title") or "Футбольное поле")
    addr_str = escape(loc.get("address") or "")
    loc_desc = f"📍 <b>{title_str}</b>" + (f" ({addr_str})" if addr_str else "")
    header_parts.append(f"🗺 <b>Локация:</b>\n{loc_desc}")

    header_text = "\n\n".join(header_parts)
    roster_text = format_game_roster(game, participants, payments)

    map_block = {
        "type": "map",
        "location": {
            "latitude": float(loc["latitude"]),
            "longitude": float(loc["longitude"]),
        },
        "zoom": 15,
        "width": 600,
        "height": 260,
    }
    return [
        {"type": "paragraph", "text": header_text},
        map_block,
        {"type": "paragraph", "text": roster_text},
    ]


def format_game_rich_html(game: dict, participants: list[dict], payments: list[dict] | None = None) -> str | None:
    loc = game.get("location")
    if not loc or loc.get("latitude") is None or loc.get("longitude") is None:
        return None

    confirmed = [p for p in participants if p["status"] == "confirmed"]
    header_parts = [format_game_header(game, len(confirmed))]
    title_str = escape(loc.get("title") or "Футбольное поле")
    addr_str = escape(loc.get("address") or "")
    lat = loc["latitude"]
    lng = loc["longitude"]
    map_url = f"https://maps.google.com/?q={lat},{lng}"
    loc_desc = f"📍 <b>{title_str}</b>" + (f" ({addr_str})" if addr_str else "")
    loc_desc += f"\n🚗 <a href=\"{map_url}\">Google Maps</a>"
    header_parts.append(f"🗺 <b>Локация:</b>\n<blockquote>{loc_desc}</blockquote>")

    header_text = "\n\n".join(header_parts)
    roster_text = format_game_roster(game, participants, payments)
    return _fit_telegram_html(f"{header_text}\n\n{roster_text}", max_length=TELEGRAM_MAX_MESSAGE_LENGTH)


def format_game_payment_message(game: dict, participants: list[dict], payments: list[dict]) -> str:
    public_card = _public_summary(game)
    if public_card:
        return public_card
    payment_by_participant_id = {str(p["participant_id"]): p for p in payments}
    confirmed = [p for p in participants if p.get("status") == "confirmed"]
    paid = []
    not_played = []
    pending = []

    for participant in confirmed:
        payment = payment_by_participant_id.get(str(participant["_id"]))
        payment_status = payment.get("status") if payment else "pending"
        name = participant.get("display_name") or "Игрок"
        if payment_status == "paid":
            paid.append(name)
        elif payment_status == "not_played":
            not_played.append(name)
        else:
            pending.append(name)

    lines = [
        "💳 <b>Сбор оплат за игру</b>",
        "",
        f"Игра: <b>{escape(game['title'])}</b>",
        f"Сумма: <b>{game['price']} грн</b>",
        "",
        f"✅ Оплатили: <b>{len(paid)}</b>",
    ]
    lines += [f"{i}. {escape(name)}" for i, name in enumerate(paid, 1)] or ["—"]
    lines += ["", f"🚫 Не играли: <b>{len(not_played)}</b>"]
    lines += [f"{i}. {escape(name)}" for i, name in enumerate(not_played, 1)] or ["—"]
    lines += ["", f"❌ Не оплатили: <b>{len(pending)}</b>"]
    lines += [f"{i}. {escape(name)}" for i, name in enumerate(pending, 1)] or ["—"]
    lines += ["", "Выберите способ оплаты ниже — «💳 Карта» или «💸 Наличка»."]
    return "\n".join(lines).strip()


def format_payments_message(game: dict, payments: list[dict]) -> str:
    public_card = _public_summary(game)
    if public_card:
        return public_card
    paid = []
    not_played = []
    pending = []
    for payment in payments:
        name = (payment.get("participant") or {}).get("display_name") or "Игрок"
        if payment["status"] == "paid":
            paid.append(name)
        elif payment["status"] == "not_played":
            not_played.append(name)
        else:
            pending.append(name)

    lines = [
        f"💳 <b>Оплата: {escape(game['title'])}</b>",
        "",
        f"Сумма: <b>{game['price']} грн</b>",
        "",
        f"✅ Оплатили: <b>{len(paid)}</b>",
    ]
    lines += [f"• {escape(name)}" for name in paid] or ["—"]
    lines += ["", f"🚫 Не играли: <b>{len(not_played)}</b>"]
    lines += [f"• {escape(name)}" for name in not_played] or ["—"]
    lines += ["", f"❌ Не оплатили: <b>{len(pending)}</b>"]
    lines += [f"• {escape(name)}" for name in pending] or ["—"]
    return "\n".join(lines)
