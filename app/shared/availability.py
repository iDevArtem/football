"""Physical opening hours, tariffs and occupied intervals across all booking channels."""

from datetime import datetime, time, timedelta
from itertools import chain
from zoneinfo import ZoneInfo

from app.shared.contracts import check

MIN = 60_000


def local(stamp, zone):
    return datetime.fromtimestamp(stamp / 1000, zone)


def instant(d, t, zone, fold):
    base = datetime.combine(d, time.fromisoformat(t))
    options = [int(base.replace(tzinfo=zone, fold=i).timestamp() * 1000) for i in (0, 1)]
    check(
        local(options[0], zone).replace(tzinfo=None) == base,
        "Такого местного времени нет. Выберите другое.",
        422,
    )
    check(
        options[0] == options[1] or fold is not None,
        "Часы переводятся назад. Выберите первое или второе вхождение.",
        422,
    )
    return options[fold or 0]


def status(b, now):
    if (b["state"] == "held" and b["until"] <= now) or (b["state"] == "requested" and b["start"] <= now):
        return "expired"
    return b["state"]


def occupies(booking, now):
    return status(booking, now) in ("held", "confirmed", "block", "completed")


def occupied(doc, sid, now, ignore=()):
    # During a move only the current product can release its own slots.
    own = (b for bid, b in doc["bookings"].items() if bid not in ignore)
    return [
        (b["start"], b["end"] + b["buffer"] * MIN)
        for b in chain(own, doc["external"])
        if b["space"] == sid and occupies(b, now)
    ]


def inside(h, d, weekday, t):
    return h["start"] <= t < h["end"] and (h["date"] == d if h.get("date") else weekday in h["days"])


def opened(place, d, weekday, t):
    return d not in place["holidays"] and any(inside(h, d, weekday, t) for h in place["hours"])


def parts(venue, s, start, end, individual=None):
    zone = ZoneInfo(venue["zone"])
    rates = sorted(s["tariffs"], key=lambda h: bool(h["date"]), reverse=True)
    result = []
    for m in range(start, end, MIN):
        current = local(m, zone)
        args = (current.date().isoformat(), current.weekday(), current.strftime("%H:%M"))
        if not opened(venue, *args) or not opened(s, *args):
            return []
        rate = individual
        if rate is None:
            rate = next((r["rate"] for r in rates if inside(r, *args)), s["rate"])
        if not result or result[-1]["rate"] != rate:
            result.append({"rate": rate, "minutes": 0})
        result[-1]["minutes"] += 1
    return result


def free_intervals(doc, sid, d, now):
    v, s = doc["venue"], doc["spaces"][sid]
    zone = ZoneInfo(v["zone"])
    busy = sorted(occupied(doc, sid, now))
    start = int(datetime.combine(d, time.min, zone).timestamp() * 1000)
    end = int(datetime.combine(d + timedelta(days=1), time.min, zone).timestamp() * 1000)
    intervals = []
    i = 0
    for stamp in range(start, end, MIN):
        while i < len(busy) and busy[i][1] <= stamp:
            i += 1
        args = (d.isoformat(), d.weekday(), local(stamp, zone).strftime("%H:%M"))
        label = (
            "closed"
            if stamp < now or not opened(v, *args) or not opened(s, *args)
            else "busy"
            if i < len(busy) and busy[i][0] <= stamp
            else "free"
        )
        if not intervals or intervals[-1]["state"] != label:
            intervals.append({"start": stamp, "state": label})
        intervals[-1]["end"] = stamp + MIN
    return intervals
