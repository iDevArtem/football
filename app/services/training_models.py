"""Strict Footbolink training requests. UTC milliseconds and integer kopecks."""

from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AfterValidator, Field, model_validator

from app.services.booking import Money, Token
from app.shared.contracts import Id, Input, safe_text

Title = Annotated[str, Field(min_length=1, max_length=64), AfterValidator(safe_text)]
Text = Annotated[str, Field(max_length=600), AfterValidator(safe_text)]
At = Annotated[int, Field(gt=0, lt=4102444800000)]
Duration = Annotated[int, Field(ge=15, le=480)]
Category = Literal["coach", "keeper_coach", "keeper", "partner", "referee", "organizer", "assistant"]
Verified = Literal["coach", "keeper_coach", "referee"]


class Command(Input):
    key: Token


class Rental(Input):
    venue: Id
    booking: Id


class Exercise(Input):
    name: Title
    minutes: int = Field(ge=1, le=480)
    goal: Text = ""
    equipment: Text = ""


class Lesson(Command):
    title: Title
    city: Title
    place: Title
    club: Id | None = None
    coach: Literal["coach", "keeper_coach"] | None = None
    format: Literal["individual", "pair", "group"]
    capacity: int = Field(ge=1, le=60)
    private: bool = False
    price: Money = 0
    start: At
    zone: str = Field(min_length=1, max_length=64)
    duration: Duration
    count: int = Field(ge=1, le=52, default=1)
    weeks: int = Field(ge=1, le=12, default=1)
    exercises: list[Exercise] = Field(default_factory=list, max_length=30)
    call: Id | None = None

    @model_validator(mode="after")
    def validate_plan(self):
        if self.format != "group" and self.capacity != (1 if self.format == "individual" else 2):
            raise ValueError("Проверьте число мест")
        if self.format == "group" and self.capacity < 3:
            raise ValueError("Для группы нужно хотя бы три места")
        if sum(x.minutes for x in self.exercises) > self.duration:
            raise ValueError("Программа длиннее занятия")
        try:
            ZoneInfo(self.zone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Неизвестный часовой пояс") from exc
        if self.call and self.count != 1:
            raise ValueError("Один клич соответствует одной тренировке")
        return self


class Profile(Command):
    name: Title
    city: Title
    description: Text
    experience: Text
    qualification: Text = ""


class Credential(Command):
    category: Verified
    proof: str = Field(min_length=3, max_length=700)


class Decision(Command):
    category: Verified
    request: Id
    until: At | None = None
    note: Text


class Offer(Command):
    id: Id | None = None
    revision: int = 0
    category: Category
    title: Title
    description: Text
    city: Title
    place: Title
    duration: Duration
    price: Money
    field_required: bool
    club: Id | None = None
    starts: list[At] = Field(min_length=1, max_length=100)


class RequestOrder(Command):
    offer: Id
    revision: int
    start: At


class Pass(Command):
    player: Id
    series: Id | None = None
    count: int = Field(ge=1, le=200)
    until: At
    price: Money


class LessonAction(Command):
    action: Literal["publish", "move", "program", "cancel", "invite", "withdraw_invite", "join",
                    "leave", "reserve", "promote", "start", "attendance", "finish", "recommend", "review"]
    revision: int
    player: Id | None = None
    start: At | None = None
    rental: Rental | None = None
    place: Title | None = None
    future: bool = False
    exercises: list[Exercise] = Field(default_factory=list, max_length=30)
    ticket: Id | None = None
    present: bool | None = None
    stars: int = Field(default=0, ge=0, le=5)
    note: Text = ""

    @model_validator(mode="after")
    def validate_target(self):
        targeted = self.action in ("reserve", "promote", "attendance", "recommend", "invite", "withdraw_invite")
        if targeted != bool(self.player):
            raise ValueError("Проверьте участника операции")
        if self.ticket and self.action != "join":
            raise ValueError("Выберите абонемент при записи")
        return self


class OrderAction(Command):
    action: Literal["accept", "reject", "confirm", "cancel", "performed", "complete", "dispute",
                    "resolve_completed", "resolve_cancelled", "review"]
    revision: int
    rental: Rental | None = None
    note: Text = ""
    stars: int = Field(default=0, ge=0, le=5)


class Payment(Command):
    kind: Literal["lesson", "ticket", "order"]
    id: Id
    player: Id | None = None
    revision: int
    amount: Money
    refund: bool = False
