"""Run inside the private backup resource. Never read production credentials from the API."""
import base64
import fcntl
import os
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from shutil import copyfileobj
from tempfile import NamedTemporaryFile

from pymongo import MongoClient

from app.ops.archive import backup, check, restore, verify

VOLUME = Path("/backups")
SECONDARY = Path("/backups-offsite")
PATTERN = "football-%Y%m%dT%H%M%S%fZ.fbk"
INTERVAL = 600
MAX_AGE = 900


def managed(directory):
    for path in sorted(directory.glob("football-*.fbk"), reverse=True):
        if path.is_symlink() or not path.is_file():
            continue
        try:
            created = datetime.strptime(path.name, PATTERN).replace(tzinfo=UTC)
        except ValueError:
            continue
        if created.strftime(PATTERN) == path.name:
            yield path, created


def prune(directory, now):
    days = set()
    for path, created in managed(directory):
        day = created.date()
        age = now - created
        if age > timedelta(days=30) or age > timedelta(days=7) and day in days:
            path.unlink()
        days.add(day)


def newest(directory):
    path, created = next(managed(directory), (None, None))
    check(path, "No completed archive")
    age = (datetime.now(UTC) - created).total_seconds()
    check(0 <= age < MAX_AGE, "Snapshot too old or clock skew")
    return path


def mounted_volume(directory):
    mounts = Path("/proc/self/mountinfo")
    mounted = directory.is_mount() or mounts.exists() and any(
        line.split()[4] == str(directory) for line in mounts.read_text().splitlines()
    )
    check(mounted, f"Mount a dedicated backup volume at {directory}")


def secondary_volume():
    mounted_volume(SECONDARY)
    check(VOLUME.stat().st_dev != SECONDARY.stat().st_dev, "Mirror requires a separate filesystem")
    return SECONDARY


def mirror(source, directory, key):
    """Publish a verified encrypted copy, never overwriting or pruning the secondary."""
    target = directory / source.name
    with NamedTemporaryFile(dir=directory, prefix=".copying-") as tmp:
        with source.open("rb") as stream:
            copyfileobj(stream, tmp, length=1024 * 1024)
        tmp.flush()
        os.fsync(tmp.fileno())
        verify(tmp, key)
        os.link(tmp.name, target)
    return target


def storage():
    mounted_volume(VOLUME)
    key = base64.b64decode(os.environ["FOOTBO_BACKUP_KEY"], validate=True)
    check(len(key) == 32, "Invalid backup key")
    return key


def execute(action, filename=None):
    key = storage()
    secondary = os.environ.get("FOOTBO_BACKUP_MIRROR", "0")
    check(secondary in ("0", "1"), "Expected FOOTBO_BACKUP_MIRROR=0 or 1")
    if action == "health":
        local = newest(VOLUME)
        if secondary == "1":
            copy = newest(secondary_volume())
            check(copy.name == local.name and copy.stat().st_size == local.stat().st_size, "Mirror behind")
        return
    if action == "list":
        for path, _ in managed(VOLUME):
            print(path.name, path.stat().st_size)
        return
    if action in ("restore", "verify"):
        path = next((p for p, _ in managed(VOLUME) if p.name == filename), None)
        check(path, "Choose an archive from list")
        start = time.monotonic()
        if action == "restore":
            with MongoClient(os.environ["FOOTBO_RESTORE_URL"], serverSelectionTimeoutMS=5000) as conn:
                count = restore(conn.get_default_database(), path, key)
        else:
            with path.open("rb") as stream:
                count = verify(stream, key)["end"]
        print(action, count, "documents", round(time.monotonic() - start, 2), "s")
        return
    check(action in ("run", "once"), "Expected run, once, list, verify, health or restore")
    with (VOLUME / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with MongoClient(os.environ["FOOTBO_BACKUP_URL"], serverSelectionTimeoutMS=5000,
                         tz_aware=True) as conn:
            db = conn.get_default_database()
            check(db.name not in {"admin", "config", "local"}, "Choose application database")
            prior = next(managed(VOLUME), None)
            if prior:
                with prior[0].open("rb") as stream:
                    check(verify(stream, key)["source"] == db.name, "Existing volume belongs to another source")
            while True:
                start = time.monotonic()
                try:
                    path = backup(db, VOLUME, key)
                    newest(VOLUME)
                    prune(VOLUME, datetime.now(UTC))
                    if secondary == "1":
                        try:
                            mirror(path, secondary_volume(), key)
                            print("Mirror verified", path.name, flush=True)
                        except Exception as exc:
                            if action == "once":
                                raise
                            # Keep the local cadence during an outage. Health stays red until recovery.
                            print("Mirror failed:", type(exc).__name__, file=sys.stderr, flush=True)
                    elapsed = time.monotonic() - start
                    print("Verified", path.name, path.stat().st_size, "bytes", round(elapsed, 2), "s", flush=True)
                    if elapsed > MAX_AGE - INTERVAL:
                        print("WARNING: backup duration exceeds safety margin", file=sys.stderr)
                except Exception as exc:
                    if action == "once":
                        raise
                    print("Backup failed:", type(exc).__name__, file=sys.stderr)
                    time.sleep(30)
                    continue
                if action == "once":
                    return
                time.sleep(max(0, INTERVAL - elapsed))


if __name__ == "__main__":
    try:
        execute(*sys.argv[1:])
    except Exception as error:
        print("Backup operation failed:", type(error).__name__, file=sys.stderr)
        sys.exit(1)
