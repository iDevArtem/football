"""Exercises only disposable MongoDB instances on loopback."""
import os
from datetime import UTC, datetime, timedelta
from time import monotonic

import pytest
from bson import ObjectId
from cryptography.exceptions import InvalidTag
from pymongo import AsyncMongoClient, MongoClient

from app.db import mongo
from app.ops.archive import backup, restore, verify
from app.ops.backup import managed, mirror, newest, PATTERN, prune
from test_live_api import local_mongo
from test_venues import instance


@pytest.mark.asyncio
async def test_verified_restore_empty_only(instance, local_mongo, tmp_path):
    port, replica = instance
    assert port != local_mongo
    name = "original_" + str(ObjectId())
    client = AsyncMongoClient("127.0.0.1", port, directConnection=True)
    target = AsyncMongoClient("127.0.0.1", local_mongo, directConnection=True)
    try:
        await mongo.ensure_schema(client[name])
        with (MongoClient("127.0.0.1", port, directConnection=True) as connection,
              MongoClient("127.0.0.1", local_mongo, directConnection=True) as destination):
            db = connection[name]
            user, game = ObjectId(), ObjectId()
            db.users.insert_one({"_id": user, "email": "test@example.invalid", "display_name": "PrivateName"})
            db.games.insert_one({"_id": game, "created_by": user, "live": {"version": 8, "score": [1, 0]}})
            db.venues.insert_one({"bookings": {"abc": {"state": "confirmed", "client": user}}})
            db.finance_spaces.insert_one({"balance": 1250, "currency": "UAH"})
            db.payments.insert_one({"participant_id": user, "game_id": game, "amount": 65})
            db.media.insert_one({"data": os.urandom(1_000_000)})
            db.football_deliveries.insert_one({"state": "pending"})
            db.footbo_runtime.insert_one({"_id": "writer", "owner": "old-lease"})
            # Match the pilot cohort and exercise multiple restore batches with incompressible media.
            users = [user, *(ObjectId() for _ in range(199))]
            games = [game, *(ObjectId() for _ in range(9))]
            db.users.insert_many([{"_id": u, "display_name": "Player"} for u in users[1:]])
            db.media.insert_many([{"owner_user_id": u, "data": os.urandom(65536)} for u in users[1:]])
            db.games.insert_many([{"_id": gid, "created_by": users[i], "status": "game_started"}
                                  for i, gid in enumerate(games[1:])])
            db.participants.insert_many([{"game_id": games[i // 15], "user_id": u, "type": "player",
                                          "position": 1 + i % 15, "status": "confirmed"}
                                         for i, u in enumerate(users[:150])])
            key = os.urandom(32)
            start = monotonic()
            path = backup(db, tmp_path, key)
            elapsed = monotonic() - start
            assert elapsed < 300 and newest(tmp_path) == path
            assert b"PrivateName" not in path.read_bytes()
            with path.open("rb") as stream:
                assert verify(stream, key)["snapshot"] is replica
            remote = tmp_path / "second-volume"
            remote.mkdir()
            with pytest.raises(InvalidTag):
                mirror(path, remote, os.urandom(32))
            assert not list(remote.iterdir())
            path = mirror(path, remote, key)
            assert newest(remote) == path and path.read_bytes() == newest(tmp_path).read_bytes()
            with pytest.raises(FileExistsError):
                mirror(path, remote, key)
            dest = destination["restore_" + str(ObjectId())]
            with pytest.raises(InvalidTag):
                restore(dest, path, os.urandom(32))
            broken = tmp_path / "bad"
            broken.write_bytes(path.read_bytes()[:-1])
            with pytest.raises(ValueError):
                restore(dest, broken, key)
            assert not dest.list_collection_names()
            start = monotonic()
            assert restore(dest, path, key) == 564
            await mongo.ensure_schema(target[dest.name])
            duration = monotonic() - start
            print({"replica": replica, "backup_s": round(elapsed, 3), "restore_s": round(duration, 3)})
            assert duration < 3600
            assert dest.users.count_documents({}) == 200
            assert dest.games.count_documents({}) == 10
            assert dest.games.find_one({"_id": game}) == db.games.find_one({"_id": game})
            assert dest.media.find_one({"owner_user_id": users[-1]}) == db.media.find_one({"owner_user_id": users[-1]})
            assert dest.venues.find_one() == db.venues.find_one()
            assert dest.finance_spaces.find_one() == db.finance_spaces.find_one()
            assert not dest.footbo_runtime.find_one({"_id": "writer"})
            with pytest.raises(ValueError):
                restore(dest, path, key)
            with pytest.raises(ValueError):
                restore(db, path, key)
    finally:
        await client.close()
        await target.close()


def test_mirror_is_opt_in_and_health_requires_current_copy(tmp_path, monkeypatch):
    from app.ops import backup as service

    local, remote = tmp_path / "primary", tmp_path / "secondary"
    local.mkdir()
    remote.mkdir()
    monkeypatch.setattr(service, "VOLUME", local)
    monkeypatch.setattr(service, "SECONDARY", remote)
    monkeypatch.setattr(service, "mounted_volume", lambda path: None)
    monkeypatch.setenv("FOOTBO_BACKUP_KEY", service.base64.b64encode(os.urandom(32)).decode())
    monkeypatch.delenv("FOOTBO_BACKUP_MIRROR", raising=False)
    name = datetime.now(UTC).strftime(PATTERN)
    (local / name).write_bytes(b"example")
    service.execute("health")
    monkeypatch.setenv("FOOTBO_BACKUP_MIRROR", "1")
    with pytest.raises(ValueError, match="separate filesystem"):
        service.execute("health")
    monkeypatch.setattr(service, "secondary_volume", lambda: remote)
    with pytest.raises(ValueError, match="No completed archive"):
        service.execute("health")
    (remote / name).write_bytes(b"short")
    with pytest.raises(ValueError, match="Mirror behind"):
        service.execute("health")
    (remote / name).write_bytes(b"example")
    service.execute("health")


def test_local_retention_and_staleness(tmp_path):
    now = datetime.now(UTC).replace(hour=12, minute=0)
    for days in (1, 6, 8, 29, 31):
        for hour in (0, 1):
            (tmp_path / (now - timedelta(days=days, hours=hour)).strftime(PATTERN)).touch()
    other = tmp_path / "football-keep.fbk"
    other.touch()
    prune(tmp_path, now)
    assert len(list(managed(tmp_path))) == 6 and other.exists()
    with pytest.raises(ValueError):
        newest(tmp_path)
