from datetime import datetime, timezone

from app.utils.location import validate_coordinates


class UserRepository:
    def __init__(self, db):
        self.db = db

    async def upsert_from_telegram(self, tg_user, is_admin: bool = False) -> dict:
        now = datetime.now(timezone.utc)
        doc = {
            "telegram_id": tg_user.id,
            "username": tg_user.username,
            "first_name": tg_user.first_name,
            "last_name": tg_user.last_name,
            "role": "admin" if is_admin else "player",
            "is_active": True,
            "updated_at": now,
        }
        await self.db.users.update_one(
            {"telegram_id": tg_user.id},
            {"$set": doc, "$setOnInsert": {"created_at": now}},
            upsert=True,
        )
        return await self.db.users.find_one({"telegram_id": tg_user.id})

    async def get_by_telegram_id(self, telegram_id: int) -> dict | None:
        return await self.db.users.find_one({"telegram_id": telegram_id})

    async def get_default_payment_details(self, telegram_id: int) -> dict:
        doc = await self.get_by_telegram_id(telegram_id)
        details = (doc or {}).get("default_payment_details")
        if isinstance(details, dict):
            return {
                "card_number": details.get("card_number", ""),
                "recipient": details.get("recipient", ""),
            }
        return {"card_number": "", "recipient": ""}

    async def set_default_payment_details(self, telegram_id: int, card_number: str, recipient: str) -> None:
        now = datetime.now(timezone.utc)
        await self.db.users.update_one(
            {"telegram_id": telegram_id},
            {
                "$set": {
                    "default_payment_details": {
                        "card_number": card_number.strip(),
                        "recipient": recipient.strip(),
                    },
                    "updated_at": now,
                },
                "$setOnInsert": {
                    "created_at": now,
                    "role": "player",
                    "is_active": True,
                    "first_name": "",
                    "last_name": None,
                    "username": None,
                },
            },
            upsert=True,
        )

    async def get_default_location(self, telegram_id: int) -> dict | None:
        doc = await self.get_by_telegram_id(telegram_id)
        loc = (doc or {}).get("default_location")
        if isinstance(loc, dict) and loc.get("latitude") is not None and loc.get("longitude") is not None:
            coords = validate_coordinates(loc["latitude"], loc["longitude"])
            if coords is None:
                return None
            return {
                "title": loc.get("title", ""),
                "address": loc.get("address", ""),
                "latitude": coords[0],
                "longitude": coords[1],
            }
        return None

    async def set_default_location(
        self,
        telegram_id: int,
        *,
        title: str,
        address: str,
        latitude: float,
        longitude: float,
    ) -> None:
        coords = validate_coordinates(latitude, longitude)
        if coords is None:
            raise ValueError("Invalid coordinates")
        now = datetime.now(timezone.utc)
        await self.db.users.update_one(
            {"telegram_id": telegram_id},
            {
                "$set": {
                    "default_location": {
                        "title": title.strip(),
                        "address": address.strip(),
                        "latitude": coords[0],
                        "longitude": coords[1],
                    },
                    "updated_at": now,
                },
                "$setOnInsert": {
                    "created_at": now,
                    "role": "player",
                    "is_active": True,
                    "first_name": "",
                    "last_name": None,
                    "username": None,
                },
            },
            upsert=True,
        )
