"""Render the public face of a game. No roster identities or payment details on the bitmap."""

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from io import BytesIO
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


# Home-68 artwork uses a 1313 px grid. Work at its native size, then downsample once.
WIDTH = 1313
BAR_HEIGHT = 155


@lru_cache(maxsize=2)
def _paper(dark):
    """Original Home-68 lighting, field and fixed labels. No sample game values."""
    with Image.open(ASSETS / ("nightcard.webp" if dark else "card.webp")) as art:
        return art.convert("RGB")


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
    ink, soft = ("#fff9e9", "#fff9ed") if dark else ("#1e401b", "#4a6238")
    lime = "#163a30" if dark else "#e5f5b8"
    image = _paper(dark).copy()
    d = ImageDraw.Draw(image)
    club = club or {}
    start = to_local(game["start_at"], get_settings().default_timezone)
    end = (start.astimezone(UTC) + timedelta(minutes=game.get("duration_minutes", 90))).astimezone(
        start.tzinfo
    )
    training = game.get("kind") in ("practice", "training")
    paired = not training and game.get("team_format", game.get("kind", "match") == "match")
    size = min(15, game.get("players_per_team") or 0) if paired else 0
    cap = game.get("max_players", 15)
    flexible = game.get("flexible_capacity")
    goal = game.get("target_players") or (None if flexible else cap)
    state = game["status"]
    full = state == "full" or count >= cap
    waiting = state in GATHERING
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
        label = None

    def text(x, y, value, px, width, color=ink, *, regular=False, anchor="ls", weight=0):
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
        d.text((x, y), value, font=font, fill=color, anchor=anchor, stroke_width=weight)
        return round(font.getlength(value))

    def pill(x, y, w, h, bg, fg, word, px, dot=None):
        d.rounded_rectangle((x, y, x + w, y + h), h // 2, bg)
        gap = 0
        if dot:
            gap = 30
            cy = y + h // 2
            d.ellipse((x + 23, cy - 9, x + 41, cy + 9), dot)
        text(x + (w + gap) // 2, y + h // 2 - 2, word, px, w - 36 - gap, fg, anchor="mm")

    if label:
        pill(52, 48, 460, 88, badge, color, label, 43, color)
    fmt = "Тренировка" if training else f"{size}×{size}" if size else "Игра"
    width = 324 if training else 232 if size >= 10 else 175
    if width > 175:
        d.rounded_rectangle((1262 - width, 48, 1262, 138), 25, "#4a7c13" if dark else "#1e401b")
    text(1262 - width // 2, 110, fmt, 42 if training else 57, width - 24, "white", anchor="ms", weight=0.4)
    name = club.get("name") or game.get("club_name")
    day = f"{_WEEKDAYS[start.weekday()]}, {start.day} {_MONTHS[start.month - 1]}".upper()
    text(54, 275, day, 48.5, 587, soft, weight=0.14)
    # Fixed digit slots keep the colon and minutes aligned even at 11:11.
    clock = ImageFont.truetype(ASSETS / "Oswald_700Bold.ttf", 222)
    for char, right in zip(start.strftime("%H:%M"), (120, 226, 268, 373, 478)):
        mask = Image.new("L", (160, 220))
        ImageDraw.Draw(mask).text((0, 200), char, font=clock, fill=255, anchor="ls", stroke_width=1)
        width = 30 if char == ":" else 60 if char == "1" else 85
        box = mask.getbbox()
        glyph = mask.crop(box).resize((width, box[3] - box[1]), Image.Resampling.LANCZOS)
        image.paste(ink, (right - width, 298 + box[1]), glyph)
    text(509, 492, end.strftime("%H:%M"), 52, 166)
    if name:
        icon = _logo(logo)
        if icon:
            image.paste(icon, (53, 155), icon)
        text(135 if icon else 53, 201, name, 39, 596, soft)
    title = game.get("title") or ("Тренировка" if training else "Футбол")
    text(52, 691, title, 72, 834, weight=0.4)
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
        approximate = not fixed and not hourly
        cost = str(amount) + (" ₴/ч" if hourly else " ₴")
        width = min(362, max(216, 123 + 32 * len(str(amount)) + (54 if approximate or hourly else 0)))
        x = 1262 - width
        d.rounded_rectangle((x, 623, 1262, 734), 56, "#ffd343" if dark else "#ffdb69")
        coffee = "#201a04" if dark else "#2c2305"
        if approximate:
            for top in (659, 681):
                wave = [(0, 8), (4, 4), (9, 2), (15, 2), (27, 10), (32, 12), (38, 11), (44, 6)]
                d.line([(x + 34 + dx, top + dy) for dx, dy in wave], coffee, width=6, joint="curve")
        indent = 54 if approximate else 0
        text(x + (width + indent) // 2, 695, cost, 58, width - 54 - indent, coffee, anchor="ms", weight=0.3)
        timing = ("до " if game.get("payment_timing") == "before" else "после ") + (
            "тренировки" if training else "игры"
        )
        text(1202, 790, timing, 41, 329, soft, regular=True, anchor="rs")
    else:
        pill(938, 623, 324, 111, lime, ink, "Цену уточним" if game.get("price_pending") else "Бесплатно", 46)
    loc = game.get("location") or {}
    private = inline and not game.get("is_public")
    venue = " · ".join(filter(None, (loc.get("title") or "Площадка уточняется", loc.get("setting"))))
    text(117, 790, venue, 48.5, 748, weight=0.25)
    address = ", ".join(
        filter(None, (club.get("city") or game.get("city"), None if private else loc.get("address")))
    )
    if address:
        text(116, 856, address, 41.75, 1140, soft, regular=True, weight=0.1)
    # The last line is followed immediately by the roster strip. Notes live in the caption.
    y = 906 if address else 840
    image = image.crop((0, 0, WIDTH, y + BAR_HEIGHT))
    d = ImageDraw.Draw(image)
    d.rectangle((0, y, WIDTH, y + BAR_HEIGHT), lime)
    bar_ink = "#efffe3" if dark else "#224420"
    d.ellipse((65, y + 43, 94, y + 72), outline=bar_ink, width=5)
    d.arc((51, y + 79, 108, y + 120), 180, 360, bar_ink, 5)
    d.arc((85, y + 44, 114, y + 72), 275, 90, bar_ink, 5)
    d.arc((86, y + 79, 128, y + 120), 275, 360, bar_ink, 5)
    bench = max(reserve, game.get("reserve_limit") or 0)
    seats = cap + bench
    total = f"{count} в составе" if flexible else f"{count + reserve} из {seats}"
    left = max(330, 165 + text(145, y + 94, total, 42, 310, bar_ink))
    if reserve:
        message = f"В резерве {reserve}"
    elif state not in REGISTRATION_OPEN:
        message = "Состав"
    elif full:
        message = "Состав набран"
    else:
        message = f"Нужно ещё {goal - count}" if goal and count < goal else "Есть места"
    message_width = text(
        1256, y + 94, message, 41, 385, "#c7f780" if dark else "#41681d", anchor="rs"
    )
    right = min(945, 1233 - message_width)
    limit = goal if flexible else seats
    if limit:
        step = (right - left) / limit
        gap = min(7, step / 3)
        for j in range(limit):
            taken = j < count or (j >= cap and j < cap + reserve)
            shade = ("#baf475" if dark else "#609728") if taken else ("#486557" if dark else "#c7df93")
            x = left + step * j + (gap if not flexible and j >= cap else 0)
            d.rounded_rectangle((x, y + 64, x + step - gap, y + 92), min(5, step / 4), shade)
        if not flexible:
            for divider in {cap, goal}:
                if divider and divider < limit:
                    tick = left + step * divider
                    d.line((tick, y + 57, tick, y + 101), bar_ink, min(7, max(1, int(gap))))
    buffer = BytesIO()
    poster = image.resize((1200, round(image.height * 1200 / WIDTH)), Image.Resampling.LANCZOS)
    poster.save(buffer, "JPEG", quality=95, subsampling=0)
    return buffer.getvalue()
