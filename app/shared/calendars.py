"""Project one product onto a physical calendar without copying its resource or lock."""

from dataclasses import dataclass

from app.shared.contracts import check

_PRIVATE = ("clients", "alerts", "outbox", "receipts")


@dataclass(frozen=True)
class CalendarScope:
    product: str
    sport: str
    aliases: frozenset[str] = frozenset()
    legacy: bool = False

    @property
    def channel(self):
        return f"channels.{self.product}"

    def accepts(self, name):
        code = name.strip().casefold()
        return code == self.sport or code in self.aliases

    def initial(self, venue):
        place = venue.copy()
        channel = {
            "managers": place.pop("managers"),
            "published": place.pop("published"),
            "listing": {},
            "clients": {},
            "alerts": [],
            "outbox": {},
            "receipts": {},
        }
        return {"venue": place, "channels": {self.product: channel}, "spaces": {}, "bookings": {}}

    def project(self, raw):
        """The legacy flat layout belongs to one product only. Never inherit another channel."""
        if "channels" in raw:
            channel = raw["channels"].get(self.product)
            if channel is None:
                return None
            permissions = {k: channel[k] for k in ("managers", "published")}
            listing = channel["listing"]
        elif self.legacy:
            channel = raw
            permissions = {}
            listing = {key: s["published"] for key, s in raw["spaces"].items()}
        else:
            return None

        spaces = {
            key: {**space, "sports": [self.sport], "published": listing[key]}
            for key, space in raw["spaces"].items()
            if key in listing and any(self.accepts(name) for name in space["sports"])
        }
        bookings = {}
        external = []
        for key, b in raw["bookings"].items():
            own = b.get("product") == self.product and b.get("sport_code") == self.sport
            legacy = self.legacy and "channels" not in raw and "product" not in b and "sport_code" not in b
            if own or legacy:
                bookings[key] = b
            else:
                # Keep enough for conflicts and schedule validation, never an ID, owner or price.
                external.append({
                    k: b[k] for k in ("space", "start", "end", "buffer", "state", "until") if k in b
                })
        return {
            "_id": raw["_id"],
            "product": self.product,
            "sport_code": self.sport,
            "config": raw["config"],
            "venue": {**raw["venue"], **permissions},
            "spaces": spaces,
            "bookings": bookings,
            "external": external,
            "physical_spaces": raw["spaces"],
            **{key: channel[key] for key in _PRIVATE},
        }

    def require(self, raw):
        view = self.project(raw) if raw else None
        check(view is not None, "Объект не найден", 404)
        return view

    def merge(self, raw, view):
        """Called under the single version check for all products. No wholesale channel replacement."""
        raw["config"] = view["config"]
        raw["bookings"].update(view["bookings"])
        place = view["venue"].copy()
        if "channels" in raw:
            channel = raw["channels"][self.product]
            channel["managers"] = place.pop("managers")
            channel["published"] = place.pop("published")
        else:
            channel = raw
        raw["venue"] = place
        for key in _PRIVATE:
            channel[key] = view[key]
        for sid, space in view["spaces"].items():
            previous = raw["spaces"].get(sid, {})
            # An edit on one site must not remove the other uses of a shared hall.
            data = {**space, "sports": previous.get("sports", space["sports"])}
            if "channels" in raw:
                channel["listing"][sid] = data.pop("published")
            raw["spaces"][sid] = data
