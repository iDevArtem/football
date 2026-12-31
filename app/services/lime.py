"""Render the public face of a game. No roster identities or payment details on the bitmap."""

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from io import BytesIO
from math import pi, sin
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from app.config.settings import get_settings
from app.services.game_money import estimated_share
from app.services.game_registration import (
    GATHERING,
    REGISTRATION_CLOSED,
    REGISTRATION_OPEN,
)
from app.services.render import _MONTHS, _WEEKDAYS, status_text
from app.utils.dates import to_local

ASSETS = Path(__file__).resolve().parents[1] / "assets" / "lime"


def counts(participants):
    return tuple(sum(p.get("status") == s for p in participants) for s in ("confirmed", "reserve"))


@lru_cache(maxsize=2)
def _paper(dark):
    # Use the same isolated field illustration as the editor, with no demo text.
    paper = Image.new("RGB", (1200, 580), "#0b2521" if dark else "#fffeef")
    glow = Image.radial_gradient("L").resize((1920, 1700)).crop((0, 850, 1200, 1430))
    paper.paste("#19472b" if dark else "#effcae", (0, 0, 1200, 580),
                glow.point(lambda n: max(0, 255 - n * 1.3)))
    with Image.open(ASSETS / ("nightcard.webp" if dark else "card.webp")) as art:
        field = art.convert("RGB").resize((570, 408), Image.Resampling.LANCZOS)
    mask = Image.radial_gradient("L").resize((708, 490)).crop((69, 41, 639, 449))
    paper.paste(field, (620, 138), mask.point(lambda n: min(255, max(0, (200 - n) * 6))))
    return paper


def _logo(data):
    if not data:
        return None
    try:
        with Image.open(BytesIO(data), formats=["PNG", "JPEG", "WEBP"]) as img:
            if img.width * img.height > 8_000_000:
                return None
            img.thumbnail((64, 64))
            return img.convert("RGBA")
    except (ValueError, OSError, Image.DecompressionBombError):
        return None


def render_jpeg(game, count, reserve, *, inline=False, club=None, logo=None, dark=False):
    ink, soft = ("#fffef1", "#b3c6b8") if dark else ("#1c391c", "#536548")
    lime = "#163a30" if dark else "#e5f5b8"
    image = Image.new("RGB", (1200, 1800), "#0b2521" if dark else "#fffeef")
    image.paste(_paper(dark))
    d = ImageDraw.Draw(image)
    club = club or {}
    start = to_local(game["start_at"], get_settings().default_timezone)
    end = (start.astimezone(UTC) + timedelta(minutes=game.get("duration_minutes", 90))).astimezone(
        start.tzinfo
    )
    training = game.get("kind") in ("practice", "training")
    paired = not training and game.get("team_format", game.get("kind", "match") == "match")
    size = min(15, game.get("players_per_team") or 0) if paired else 0
    teams = game.get("teams_count") or 2
    cap = game.get("max_players", 15)
    flexible = game.get("flexible_capacity")
    goal = game.get("target_players") or (None if flexible else cap)
    state = game["status"]
    full = state == "full" or count >= cap
    waiting = state in GATHERING
    color, badge = "#185b29", "#e2f4b4"
    if state in REGISTRATION_CLOSED:
        label, color, badge = "Запись закрыта", "#4c5a3d", "#e6ecdc"
    elif state not in REGISTRATION_OPEN:
        label = status_text(state).rstrip(" ⚽🏁").capitalize()
        color, badge = "#704708", "#ffefbe"
    elif full and game.get("reserve_limit") is not None and reserve >= game["reserve_limit"]:
        label, color, badge = "Мест нет", "#4c5a3d", "#e6ecdc"
    elif full:
        label, color, badge = "Только резерв", "#874516", "#ffead7"
    elif waiting:
        label, color, badge = "Сбор игроков", "#704708", "#ffefbe"
    else:
        label = "Запись открыта"

    def text(x, y, value, px, width, color=ink, *, regular=False, anchor="lm"):
        value = " ".join(str(value).split())[:360]
        fontfile = "Manrope_400Regular.ttf" if regular else "Manrope_700Bold.ttf"
        font = ImageFont.truetype(ASSETS / fontfile, px)
        if font.getlength(value) > width:
            font = ImageFont.truetype(ASSETS / fontfile, round(px * 0.83))
            if font.getlength(value) > width:
                lo, hi = 0, len(value)
                while lo < hi:
                    mid = (lo + hi + 1) // 2
                    if font.getlength(value[:mid] + "…") <= width:
                        lo = mid
                    else:
                        hi = mid - 1
                value = value[:lo].rstrip() + "…"
        d.text((x, y), value, font=font, fill=color, anchor=anchor)
        return round(font.getlength(value))

    def pill(x, y, w, h, bg, fg, word, px, dot=None, radius=None):
        d.rounded_rectangle((x, y, x + w, y + h), radius or h // 2, bg)
        gap = 0
        if dot:
            gap = 30
            cy = y + h // 2
            d.ellipse((x + 23, cy - 9, x + 41, cy + 9), dot)
        text(x + (w + gap) // 2, y + h // 2 - 2, word, px, w - 36 - gap, fg, anchor="mm")

    if dark and label == "Запись открыта":
        color, badge = "#112915", "#c7f780"
    pill(48, 45, 418, 78, badge, color, label, 39, color)
    fmt = "Тренировка" if training else f"{size}×{size}" if size else "Игра"
    width = 300 if training else 194 if size >= 10 else 158
    pill(1152 - width, 45, width, 80, "#477214" if dark else "#1e3c20",
         "white", fmt, 38 if training else 51, radius=22)
    name = club.get("name") or game.get("club_name")
    top = 192 if name else 230
    text(
        48,
        top,
        f"{_WEEKDAYS[start.weekday()]}, {start.day} {_MONTHS[start.month - 1]}".upper(),
        44,
        526,
        ink if dark else soft,
    )
    clock = ImageFont.truetype(ASSETS / "Oswald_700Bold.ttf", 205)
    digits = start.strftime("%H:%M")
    left, upper, right, lower = clock.getbbox(digits)
    stamp = Image.new("L", (right - left, lower - upper))
    ImageDraw.Draw(stamp).text((-left, -upper), digits, font=clock, fill=255)
    stamp = stamp.resize((390, 170), Image.Resampling.LANCZOS)
    image.paste(ink, (48, top + 52, 438, top + 222), stamp)
    text(466, top + 144, "до", 33, 74, soft)
    text(466, top + 198, end.strftime("%H:%M"), 46, 136)
    if name:
        icon = _logo(logo)
        if icon:
            image.paste(icon, (48, 481), icon)
        else:
            d.polygon([(49, 487), (101, 487), (97, 524), (75, 541), (53, 524)], ink)
            d.regular_polygon((75, 508, 12), 5, fill=lime)
        text(125, 510, name, 36, 594, soft)
    title = game.get("title") or ("Тренировка" if training else "Футбол")
    text(48, 609, title, 68, 755)
    rate = game.get("hourly_rate", 600)
    fixed = game.get("price", 0)
    hourly = flexible and not goal and not fixed
    amount = fixed or (
        rate
        if hourly
        else estimated_share(
            {
                **game,
                "hourly_rate": rate,
                "max_players": cap,
                "duration_minutes": game.get("duration_minutes", 90),
            }
        )
    )
    if amount and not game.get("price_pending"):
        # Draw the estimate mark independently of the bundled font coverage.
        approximate = not fixed and not hourly
        cost = str(amount) + (" ₴/ч" if hourly else " ₴")
        width = min(338, 126 + 29 * len(str(amount)) + (35 if approximate or hourly else 0))
        x = 1152 - width
        d.rounded_rectangle((x, 570, 1152, 669), 50, "#ffdb69")
        if approximate:
            for y in (610, 629):
                d.line([(x + 33 + i, y - 5 * sin(i * pi / 19)) for i in range(39)], "#372e07", 6)
        text(
            x + (width + 52 * approximate) // 2,
            616,
            cost,
            51,
            width - 47 - 52 * approximate,
            "#372e07",
            anchor="mm",
        )
        timing = ("до " if game.get("payment_timing") == "before" else "после ") + (
            "тренировки" if training else "игры"
        )
        text(1098, 708, timing, 37, 305, ink if dark else soft, regular=True, anchor="rm")
    else:
        pill(856, 570, 296, 94, lime, ink, "Цену уточним" if game.get("price_pending") else "Бесплатно", 42)
    loc = game.get("location") or {}
    private = inline and not game.get("is_public")
    venue = " · ".join(filter(None, (loc.get("title") or "Площадка уточняется", loc.get("setting"))))
    d.ellipse((53, 686, 88, 721), outline=soft, width=5)
    d.ellipse((65, 698, 76, 709), fill=soft)
    d.line([(55, 712), (70, 734), (86, 712)], soft, 5)
    length = text(106, 706, venue, 43, 724)
    if not private and loc.get("hint") and length < 555:
        text(120 + length, 708, "· " + loc["hint"], 32, 700 - length, soft, regular=True)
    address = ", ".join(
        filter(None, (club.get("city") or game.get("city"), None if private else loc.get("address")))
    )
    y = 770
    if address:
        text(106, y, address, 38, 1038, soft, regular=True)
        y += 60
    details = []
    if start.date() != end.date():
        details.append("Окончание на следующий день")
    if waiting:
        details.append("Ждём подтверждения организатора")
    if game.get("coach"):
        details.append("Тренер · " + game["coach"])
    if game.get("program"):
        details.append(game["program"])
    if size and teams >= 3:
        details.append(f"{teams} " + ("команды" if teams in (3, 4) else "команд") + f" по {size}")
    if goal and (goal < cap or flexible):
        details.append(
            f"Минимум {goal}"
            + (" · можно больше" if flexible else "")
            + (f" · цена при {goal} участниках" if rate and not fixed else "")
        )
    if state in REGISTRATION_OPEN and get_settings().max_friends_per_game > 0:
        if game.get("friends_allowed"):
            details.append("Можно записать друзей")
        elif game.get("friends_allowed_after") and not game.get("friends_auto_open_suppressed"):
            when = to_local(game["friends_allowed_after"], get_settings().default_timezone)
            if when > datetime.now(UTC):
                details.append(f"Запись друзей с {when:%d.%m в %H:%M}")
    for line in details:
        text(48, y, line, 37, 1100, soft)
        y += 57
    # Registration and the reserve are separate, even when the main roster has a vacancy.
    # Keep the line above the meter clear for the native formation action in the app.
    y = max(954, y + (124 if paired else 12))
    d.rectangle((0, y, 1200, y + 141), lime)
    d.ellipse((64, y + 42, 90, y + 68), outline=ink, width=5)
    d.arc((49, y + 74, 105, y + 110), 180, 360, ink, 5)
    d.arc((81, y + 43, 108, y + 69), 275, 90, ink, 5)
    d.arc((84, y + 74, 122, y + 107), 275, 360, ink, 5)
    bench = max(reserve, game.get("reserve_limit") or 0)
    seats = cap + bench
    total = f"{count} в составе" if flexible else f"{count + reserve} из {seats}"
    left = max(302, 152 + text(132, y + 70, total, 38, 303))
    if reserve:
        message = f"В резерве {reserve}"
    elif state not in REGISTRATION_OPEN:
        message = "Состав"
    elif full:
        message = "Состав набран"
    else:
        message = f"Нужно ещё {goal - count}" if goal and count < goal else "Есть места"
    right = min(864, 1126 - text(1152, y + 70, message, 38, 359,
                                 "#c7f780" if dark else "#41681d", anchor="rm"))
    limit = goal if flexible else seats
    if limit:
        step = (right - left) / limit
        for j in range(limit):
            taken = j < count or (j >= cap and j < cap + reserve)
            shade = ("#baf475" if dark else "#609728") if taken else ("#486557" if dark else "#c7df93")
            x = left + step * j
            d.rounded_rectangle((x, y + 57, x + step - min(6, step / 3), y + 83), min(4, step / 4), shade)
        if not flexible:
            for divider in {cap, goal}:
                if divider and divider < limit:
                    tick = left + step * divider - min(3, step / 6)
                    d.line((tick, y + 50, tick, y + 90), ink, 5)
    buffer = BytesIO()
    image.crop((0, 0, 1200, y + 141)).save(buffer, "JPEG", quality=92, subsampling=0)
    return buffer.getvalue()
