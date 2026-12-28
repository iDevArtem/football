"""Soft warnings and hard limits for embedded calendars and journals, in BSON bytes."""
import logging

from bson import BSON

from app.shared.contracts import check

LIMITS = {"venues": 13_000_000, "football_training": 13_000_000, "finance_spaces": 15_000_000}
CALENDAR_UPDATE_LIMIT = 15_500_000


def warning_bytes(collection):
    return LIMITS[collection] * 4 // 5


def check_capacity(collection, doc, message, *, update=False):
    size = len(BSON.encode(doc))
    if size >= warning_bytes(collection):
        logging.getLogger(__name__).warning(
            "Document near capacity: collection=%s bytes=%d new_entry_limit=%d",
            collection, size, LIMITS[collection],
        )
    check(size < (CALENDAR_UPDATE_LIMIT if update else LIMITS[collection]), message, 409)
