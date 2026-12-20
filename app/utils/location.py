import math

from app.config.limits import limits


def validate_coordinates(latitude: float, longitude: float) -> tuple[float, float] | None:
    """Validate that lat/lng are finite numbers within geographic bounds."""
    try:
        lat = float(latitude)
        lng = float(longitude)
    except (ValueError, TypeError):
        return None
    if not (math.isfinite(lat) and math.isfinite(lng)):
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
        return None
    return lat, lng


def parse_location_input(text: str) -> dict | None:
    if not text:
        return None
    raw = text.strip()
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    if len(parts) < 2:
        return None

    coords = validate_coordinates(parts[-2], parts[-1])
    if coords is None:
        return None
    lat, lng = coords

    if len(parts) == 2:
        title = "Футбольное поле"
        address = ""
    elif len(parts) == 3:
        title = parts[0]
        address = ""
    else:
        title = parts[0]
        address = ", ".join(parts[1:-2])

    return {
        "title": title[:limits.max_location_title_length],
        "address": address[:limits.max_address_length],
        "latitude": lat,
        "longitude": lng,
    }
