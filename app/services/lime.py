"""Render the public face of a game. No roster identities or payment details on the bitmap."""

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from io import BytesIO
from math import cos, pi, sin
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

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
INK, SOFT, LIME = "#254720", "#4c6137", "#e5f6b9"
CHIPS = (("#fb3544", "#9e1228"), ("#2587fb", "#093d9a"), ("#ffd12d", "#aa6a00"), ("#ffffff", "#55726b"))


def counts(participants):
    return tuple(sum(p.get("status") == s for p in participants) for s in ("confirmed", "reserve"))


def _positions(size, training):
    if not size:
        if training:
            return [(x, y) for x in (30, 162, 58, 134, 84, 108) for y in (35, 93)]
        return [(x, y) for x in (30, 162, 74, 118) for y in (32, 96, 64)]
    side = [(29, 64), (52, 27), (52, 101), (79, 42), (79, 86)]
    if size != 5:
        side = [(27, 64)]
        columns = 1 if size < 5 else 2 if size < 10 else 3 if size <= 13 else 4
        for col in range(columns):
            rows = (size - len(side) + columns - col - 1) // (columns - col)
            x = 71 if columns == 1 else 44 + 39 * col / (columns - 1)
            side.extend((x, 13 + 102 * (i + 0.5) / rows) for i in range(rows))
    return [point for x, y in side for point in ((x, y), (192 - x, 128 - y))]


def _pitch(size, training, count, reserve, third):
    # Same 192 × 128 turf and projection as LimePitch on the web. Supersample thin net lines.
    layer = Image.new("RGBA", (1008, 672))
    d = ImageDraw.Draw(layer)

    def point(u, v):
        return (round(3 * (24 + 0.91 * u + 0.88 * v)), round(3 * (126 - 0.46 * u + 0.44 * v)))

    def chip(x, y, color, scale=1):
        face, edge = CHIPS[color]
        w, h = round(27 * scale), round(18 * scale)
        for dy, fill in ((6, "#15351e66"), (-8, edge), (-18, face)):
            cy = y + round(dy * scale)
            d.ellipse((x - w, cy - h, x + w, cy + h), fill, edge if dy == -18 else None, 3)
        d.arc((x - w + 6, cy - h + 5, x + w - 6, cy + h - 4), 207, 280, "#ffffffc4", 4)

    def bench(n, color):
        n = min(5, n)
        coords = [
            point((118 if color == 3 else 95) + (j - (n - 1) / 2) * 24, -16 if color == 3 else 156)
            for j in range(n)
        ]
        for x, y in coords:
            d.ellipse((x - 34, y - 33, x + 34, y + 32), "#698e80" if color == 3 else "#ffe69a")
        for x, y in coords:
            chip(x, y, color)

    def net(u):
        x, y = point(u, 50)
        d.line([(x, y), (x, y - 45), (x + 75, y - 8), (x + 75, y + 37)], "#fff", 6)
        for j in range(6):
            d.line((x + j * 15, y - 45 + j * 7.5, x + j * 15, y + j * 7.5), "white", 3)
        for j in range(1, 4):
            d.line((x, y - j * 11, x + 75, y + 37 - j * 11), "white", 3)

    bench(reserve, 3)
    d.polygon([(72, 378), (411, 547), (934, 282), (934, 315), (411, 580), (72, 411)], "#075e3f")
    d.polygon([(72, 378), (411, 547), (411, 580), (72, 411)], "#178451")
    for x in range(0, 192, 16):
        d.polygon(
            [point(x, 0), point(x + 16, 0), point(x + 16, 128), point(x, 128)],
            "#3cae40" if x % 32 else "#62c546",
        )
    for line in (
        [(8, 8), (184, 8), (184, 120), (8, 120), (8, 8)],
        [(96, 8), (96, 120)],
        [(96 + 18 * cos(i * pi / 24), 64 + 18 * sin(i * pi / 24)) for i in range(49)],
    ):
        d.line([point(*p) for p in line], "white", 5)
    for x, k in ((8, 1), (184, -1)):
        for w, y in ((29, 30), (11, 45)):
            d.line(
                [point(x, y), point(x + k * w, y), point(x + k * w, 128 - y), point(x, 128 - y)], "white", 5
            )
    net(190)
    if training:
        for u in (37, 60, 83, 106):
            x, y = point(u, 64)
            d.polygon([(x - 22, y), (x - 5, y - 44), (x + 5, y - 44), (x + 22, y)], "#ff7215", "#af4106", 3)
            d.line((x - 11, y - 17, x + 11, y - 17), "white", 9)
        x, y = point(139, 64)
        d.ellipse((x - 23, y - 23, x + 23, y + 23), "white", INK, 4)
        d.regular_polygon((x, y, 11), 5, fill=INK)
    spots = _positions(size, training)
    for j, p in enumerate(spots[:count]):
        chip(*point(*p), j % 2 if size else 1, 0.68 if size >= 10 else 0.82 if size >= 6 else 1)
    net(8)
    extra = max(0, count - len(spots))
    if third:
        bench(min(size, extra), 2)
    return layer.resize((600, 400), Image.Resampling.LANCZOS), extra


@lru_cache(maxsize=1)
def _paper():
    paper = Image.new("RGB", (1200, 580), "#fffef0")
    mask = Image.radial_gradient("L").resize((1680, 1320)).crop((-300, 530, 900, 1110))
    mask.paste(255, (0, 0, 300, 580))
    mask = mask.point(lambda n: min(255, n * 1.54))
    paper.paste("#e1fb8c", (0, 0, 1200, 580), mask.point(lambda n: 255 - n))
    d = ImageDraw.Draw(paper, "RGBA")
    for y in range(0, 580, 16):
        for x in range(0, 1200, 16):
            opacity = max(0, 58 - abs(x + y - 1070) // 5)
            if opacity:
                d.ellipse((x, y, x + 5, y + 5), (39, 108, 60, opacity))
    d.ellipse((665, -55, 1240, 520), outline="#ffffff9c", width=6)
    for y in (245, 300, 342):
        d.line((450, 570, 1220, y - 170), "#ffffff66", 21 if y == 245 else 8)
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


def render_jpeg(game, count, reserve, *, inline=False, club=None, logo=None):
    image = Image.new("RGB", (1200, 1600), "#fffef0")
    image.paste(_paper())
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
    full = count >= cap
    state = game["status"]
    waiting = state in GATHERING
    color, badge = "#185b29", "#e2f4b4"
    if state in REGISTRATION_CLOSED:
        label, color, badge = "Запись закрыта", "#4c5a3d", "#e6ecdc"
    elif state not in REGISTRATION_OPEN:
        label = status_text(state).rstrip(" ⚽🏁").capitalize()
        color, badge = "#704708", "#ffefbe"
    elif full:
        label, color, badge = "Только резерв", "#874516", "#ffead7"
    elif waiting:
        label, color, badge = "Сбор игроков", "#704708", "#ffefbe"
    else:
        label = "Запись открыта"

    def text(x, y, value, px, width, color=INK, *, regular=False, anchor="lm"):
        value = " ".join(str(value).split())[:360]
        fontfile = "Inter_400Regular.ttf" if regular else "Inter_700Bold.ttf"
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

    pill(48, 45, 418, 78, badge, color, label, 37, color)
    fmt = "Тренировка" if training else f"{size}×{size}" if size else "Игра"
    width = 300 if training else 194 if size >= 10 else 158
    pill(1152 - width, 45, width, 80, INK, "white", fmt, 38 if training else 49, radius=22)
    name = club.get("name") or game.get("club_name")
    top = 206 if name else 236
    text(
        48,
        top,
        f"{_WEEKDAYS[start.weekday()]}, {start.day} {_MONTHS[start.month - 1]}".upper(),
        42,
        526,
        SOFT,
    )
    clock = ImageFont.truetype(ASSETS / "Oswald_700Bold.ttf", 205)
    digits = start.strftime("%H:%M")
    left, upper, right, lower = clock.getbbox(digits)
    stamp = Image.new("L", (right - left, lower - upper))
    ImageDraw.Draw(stamp).text((-left, -upper), digits, font=clock, fill=255)
    stamp = stamp.resize((398, 171), Image.Resampling.LANCZOS)
    image.paste(INK, (48, top + 52, 446, top + 223), stamp)
    text(466, top + 144, "до", 33, 74, SOFT)
    text(466, top + 198, end.strftime("%H:%M"), 44, 136)
    if name:
        icon = _logo(logo)
        if icon:
            image.paste(icon, (48, 481), icon)
        else:
            d.polygon([(49, 487), (101, 487), (97, 524), (75, 541), (53, 524)], INK)
            d.regular_polygon((75, 508, 12), 5, fill=LIME)
        text(125, 510, name, 36, 594, SOFT)
    field, extra = _pitch(size, training, count, reserve, bool(size and teams >= 3))
    shadow = field.getchannel("A").filter(ImageFilter.GaussianBlur(14)).point(lambda v: v // 5)
    image.paste("#113621", (597, 163, 1197, 563), shadow)
    image.paste(field, (597, 140), field)
    if reserve:
        pill(579, 142, 220, 52, "#405b50", "white", f"Резерв {reserve}", 32, "white")
    if extra:
        third = size and teams >= 3 and extra <= size
        caption = f"3-я команда · {extra}/{size}" if third else f"Ещё {extra}"
        w = 400 if third else 226
        pill(1152 - w, 488, w, 53, "#fff3c7", "#644800", caption, 32, "#ffcd1a" if third else None)

    title = game.get("title") or ("Тренировка" if training else "Футбол")
    text(48, 609, title, 64, 755)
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
    if amount:
        # The bundled Inter subset lacks ≈. Draw its two strokes separately.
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
        text(1000, 708, timing, 35, 305, SOFT, regular=True, anchor="mm")
    else:
        pill(856, 570, 296, 94, LIME, INK, "Бесплатно", 42)
    loc = game.get("location") or {}
    private = inline and not game.get("is_public")
    venue = " · ".join(filter(None, (loc.get("title") or "Площадка уточняется", loc.get("setting"))))
    d.ellipse((53, 686, 88, 721), outline=SOFT, width=5)
    d.ellipse((65, 698, 76, 709), fill=SOFT)
    d.line([(55, 712), (70, 734), (86, 712)], SOFT, 5)
    length = text(106, 706, venue, 43, 724)
    if not private and loc.get("hint") and length < 555:
        text(120 + length, 708, "· " + loc["hint"], 32, 700 - length, SOFT, regular=True)
    address = ", ".join(
        filter(None, (club.get("city") or game.get("city"), None if private else loc.get("address")))
    )
    y = 770
    if address:
        text(106, y, address, 38, 1038, SOFT, regular=True)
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
    if size and teams > 3:
        details.append(f"{teams} " + ("команды" if teams == 4 else "команд") + f" по {size}")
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
        text(48, y, line, 37, 1100, SOFT)
        y += 57
    y += 12
    d.rectangle((0, y, 1200, y + 139), LIME)
    d.ellipse((64, y + 42, 90, y + 68), outline=INK, width=5)
    d.arc((49, y + 74, 105, y + 110), 180, 360, INK, 5)
    d.arc((81, y + 43, 108, y + 69), 275, 90, INK, 5)
    d.arc((84, y + 74, 122, y + 107), 275, 360, INK, 5)
    left = 132 + text(132, y + 69, f"{count} в составе" if flexible else f"{count} из {cap}", 40, 316) + 28
    message = (
        "Состав набран" if full else f"Нужно ещё {goal - count}" if goal and count < goal else "Есть места"
    )
    if state not in REGISTRATION_OPEN:
        message = f"Резерв · {reserve}" if reserve else "Состав"
    right = 1126 - text(1152, y + 69, message, 40, 385, "#3f6e14", anchor="rm")
    limit = goal if flexible else cap
    if limit:
        if limit <= 24:
            step = (right - left) / limit
            for j in range(limit):
                d.rounded_rectangle(
                    (left + step * j, y + 57, left + step * (j + 1) - min(7, step / 3), y + 82),
                    4,
                    "#619622" if j < count else "#c6df93",
                )
        else:
            d.rounded_rectangle((left, y + 57, right, y + 82), 8, "#c6df93")
            if count:
                d.rounded_rectangle(
                    (left, y + 57, left + (right - left) * min(count / limit, 1), y + 82), 5, "#619622"
                )
        if goal and goal < limit:
            tick = left + (right - left) * goal / limit
            d.line((tick, y + 50, tick, y + 89), INK, 6)
    buffer = BytesIO()
    image.crop((0, 0, 1200, y + 139)).save(buffer, "JPEG", quality=92, subsampling=0)
    return buffer.getvalue()
