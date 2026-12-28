"""City messages. Only link a speaker to characters this viewer can already identify."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import Field, field_validator, model_validator

from app.api.dependencies import require_verified_user
from app.api.routers.calls import on_field
from app.api.routers.community import Session, active, millis
from app.services.game_calls import refresh_recruitment
from app.services.community import adult, matches, paired, rate, restricted
from app.shared.contracts import Id, Input, Short, check, oid, safe_text

router = APIRouter(prefix="/community/field-chat", tags=["community"])
PAGE = 30
SPEECH_MS = 7000


class Message(Input):
    city: Short
    text: str | None = Field(default=None, min_length=1, max_length=180)
    reaction: Literal["👋", "👍", "⚽", "😂", "❤️"] | None = None
    _city = field_validator("city")(safe_text)

    @model_validator(mode="after")
    def content(self):
        if (self.text is None) == (self.reaction is None):
            raise ValueError("Отправьте текст или реакцию")
        if self.text:
            self.text = safe_text(" ".join(self.text.split()))
            if not any(c.isprintable() and not c.isspace() for c in self.text):
                raise ValueError("Введите сообщение")
        return self


@router.post("")
async def post_message(body: Message, ctx: Session):
    active(ctx)
    check(adult(ctx.me), "Для публикации в чате города нужна возрастная группа 18+")
    await require_verified_user(ctx.account)
    await rate(ctx.db, ctx.uid, "field_chat", 2)
    row = {
        "city": body.city.casefold(),
        "owner": ctx.uid,
        "alias": ctx.me["community"]["alias"],
        "at": millis(),
        "text": body.text,
        "reaction": body.reaction,
    }
    result = await ctx.db.field_messages.insert_one(row)
    return {"id": str(result.inserted_id)}


def visible(ctx, row):
    owner = ctx.users.get(row["owner"])
    return (
        not row.get("hidden")
        and owner
        and owner.get("community")
        and adult(owner)
        and (ctx.uid == row["owner"] or paired(ctx.me, owner))
    )


async def read_message(ctx, key):
    row = await ctx.db.field_messages.find_one({"_id": oid(key)})
    if row:
        await ctx.load([row["owner"]])
    check(row and visible(ctx, row), "Сообщение недоступно", 404)
    return row


async def characters(ctx, city, calls, speakers):
    """The viewer knows call authors and, for their own calls, accepted reply keys."""
    if not calls or not speakers:
        return
    rows = await ctx.db.calls.find({"_id": {"$in": [oid(key) for key in calls]}}).to_list()
    await ctx.load([r["owner"] for r in rows])
    await refresh_recruitment(ctx, rows, ctx.uid)
    for row in rows:
        if not matches(row, city) or not ctx.visible(ctx.me, row) or not on_field(ctx, row):
            continue
        key = str(row["_id"])
        if row["owner"] in speakers:
            speakers[row["owner"]].append(key)
        if row["owner"] == ctx.uid:
            for uid, targets in speakers.items():
                reply = row["responses"].get(str(uid))
                if (
                    reply
                    and reply["state"] in ("accepted", "joining", "joined")
                    and ctx.visible(ctx.users[uid], row)
                ):
                    targets.append(key + "-" + reply["key"])


@router.get("")
async def messages(
    ctx: Session,
    city: Short,
    calls: Annotated[list[Id] | None, Query(max_length=6)] = None,
    before: Id | None = None,
    preview: bool = False,
):
    check(not restricted(ctx.me), "Доступ к сообществу временно ограничен")
    city = city.strip().casefold()
    check(city, "Выберите город", 422)
    now = millis()
    query = {"city": city, "hidden": {"$ne": True}}
    if before:
        cursor = await ctx.db.field_messages.find_one({"_id": oid(before), "city": city}, {"at": 1})
        check(cursor, "Страница недоступна", 404)
        query["$or"] = [
            {"at": {"$lt": cursor["at"]}},
            {"at": cursor["at"], "_id": {"$lt": cursor["_id"]}},
        ]
    elif preview:
        query["at"] = {"$gt": now - SPEECH_MS}
    if blocked := ctx.me.get("community_blocks"):
        query["owner"] = {"$nin": blocked}
    # Page by visible messages. A block must not produce a blank page or expose
    # a blocked author's message id as a cursor.
    rows = []
    async with ctx.db.field_messages.find(query).sort([("at", -1), ("_id", -1)]) as stream:
        while len(rows) <= PAGE and (batch := await stream.to_list(length=PAGE + 1)):
            await ctx.load([r["owner"] for r in batch])
            rows.extend(row for row in batch if visible(ctx, row))
            if len(batch) <= PAGE:
                break
    speakers = {}
    items = []
    for row in rows[:PAGE]:
        author = row["owner"]
        item = {
            "id": str(row["_id"]),
            "name": row["alias"],
            "mine": author == ctx.uid,
            "at": row["at"],
            "text": row["text"],
            "reaction": row["reaction"],
        }
        # No account id, membership or response list travels with the message.
        if not before and row["at"] > now - SPEECH_MS and author not in speakers and len(speakers) < 3:
            item["anchors"] = speakers[author] = []
            item["remaining"] = row["at"] + SPEECH_MS - now
        elif preview:
            continue
        items.append(item)
    await characters(ctx, city, calls, speakers)
    return {
        "items": items[::-1],
        "before": str(rows[PAGE - 1]["_id"]) if len(rows) > PAGE and not preview else None,
    }
