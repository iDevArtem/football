"""Shared request types and utilities. No dependencies on football or community rules."""

import json
import re
from hashlib import sha256
from typing import Annotated

from bson import ObjectId
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

Id = Annotated[str, Field(pattern=r"^[a-f0-9]{24}$")]
Short = Annotated[str, Field(min_length=1, max_length=64)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


def digest(data):
    return sha256(json.dumps(data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def check(condition, message="Действие недоступно", status=403):
    if not condition:
        raise HTTPException(status, message)


def oid(raw):
    check(ObjectId.is_valid(raw), "Запись не найдена", 404)
    return ObjectId(raw)


def safe_text(value):
    if re.search(r"@|https?[:/]|www\.|t\.me/|(?:\d[\s.()+-]*){7}|\d{1,3}[.,]\d{4,}", value, re.IGNORECASE):
        raise ValueError("Уберите контакты, ссылки и координаты")
    return value
