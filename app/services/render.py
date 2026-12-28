from decimal import Decimal
from html import escape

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
    if target and status in ("registration_open", "friends_allowed", "full", "registration_closed"):
        left = target - confirmed_count
        ready = "Группа набрана" if game.get("kind") in ("training", "practice") else "Можно играть"
        lines.append(f"Нужно ещё {left} · записались {confirmed_count}" if left > 0 else f"{ready} · собрались {confirmed_count}")
    if game.get("program"):
        lines.append("📋 " + escape(game["program"]))
    if game.get("flexible_capacity"):
        lines.append(f"Открытый набор до {max_players} человек")

    if status in ("payment_collection", "closed") and (game.get("price") or game.get("total_cost")):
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


def _game_link(game: dict) -> str:
    settings = get_settings()
    bot = settings.bot_username.lstrip("@")
    url = (f"https://t.me/{bot}?startapp=game_{game['_id']}" if bot else
           f"{settings.webapp_url.rstrip('/')}/app?game_id={game['_id']}")
    return f'<a href="{escape(url)}">Открыть встречу</a>'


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
    elif status == "registration_closed":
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


def format_game_message(game: dict, participants: list[dict], payments: list[dict] | None = None) -> str:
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
