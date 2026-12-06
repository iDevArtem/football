from datetime import datetime, time, timezone
import re
from zoneinfo import ZoneInfo

_TIME_RE = re.compile(r"^(\d{2}):(\d{2})$")


def now_tz(tz_name: str) -> datetime:
    return datetime.now(ZoneInfo(tz_name))


def parse_date_time(date_raw: str, time_raw: str, tz_name: str) -> datetime:
    day = datetime.strptime(date_raw, "%Y-%m-%d").date()
    match = _TIME_RE.match((time_raw or "").strip())
    if not match:
        raise ValueError("Invalid time format, expected HH:MM")
    hour, minute = int(match.group(1)), int(match.group(2))
    tz = ZoneInfo(tz_name)
    dt = datetime.combine(day, time(hour, minute), tzinfo=tz)
    # Reject nonexistent spring-forward DST wall times (round-trip mismatch)
    round_trip = dt.astimezone(timezone.utc).astimezone(tz)
    if round_trip.replace(tzinfo=None) != dt.replace(tzinfo=None):
        raise ValueError(f"Nonexistent local time during DST transition: {date_raw} {time_raw}")
    return dt


def to_utc(dt: datetime, tz_name: str) -> datetime:
    """Normalize datetime to timezone-aware UTC (naive values treated as tz_name)."""
    if not isinstance(dt, datetime):
        return dt
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ZoneInfo(tz_name))
    return dt.astimezone(timezone.utc)


def to_local(dt: datetime, tz_name: str) -> datetime:
    """Convert UTC/aware (or naive UTC from legacy DB) datetime to local tz_name."""
    if not isinstance(dt, datetime):
        return dt
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(ZoneInfo(tz_name))


def format_iso_utc(dt: datetime | None) -> str | None:
    """Format a datetime as RFC 3339 UTC string with trailing 'Z'."""
    if dt is None:
        return None
    if not isinstance(dt, datetime):
        return str(dt)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")
