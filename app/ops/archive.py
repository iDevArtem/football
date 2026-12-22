"""Encrypted logical snapshots of the application database, including uploaded media."""
from contextlib import nullcontext
from datetime import UTC, datetime
from hashlib import sha256
from os import fsync, urandom
from pathlib import Path
from struct import pack, unpack
from tempfile import NamedTemporaryFile
from zlib import compress, decompress

from bson import BSON
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pymongo import IndexModel

MAGIC = b"FOOTBO1"
MAX_FRAME = 20_000_000


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def seal(stream, key, records):
    check(len(key) == 32, "Expected a 32-byte archive key")
    cipher = AESGCM(key)
    header = MAGIC + urandom(16)
    stream.write(header)
    for i, record in enumerate(records):
        nonce = urandom(12)
        payload = compress(BSON.encode(record), 3)
        block = nonce + cipher.encrypt(nonce, payload, header + pack(">Q", i))
        check(len(block) <= MAX_FRAME, "Archive record too large")
        stream.write(pack(">I", len(block)) + block)


def open_records(stream, key):
    stream.seek(0)
    header = stream.read(len(MAGIC) + 16)
    check(header.startswith(MAGIC) and len(key) == 32, "Invalid archive or key")
    cipher = AESGCM(key)
    i = 0
    while True:
        prefix = stream.read(4)
        check(len(prefix) == 4, "Truncated archive")
        size, = unpack(">I", prefix)
        check(28 <= size <= MAX_FRAME, "Invalid archive record size")
        block = stream.read(size)
        check(len(block) == size, "Truncated archive record")
        plain = cipher.decrypt(block[:12], block[12:], header + pack(">Q", i))
        record = BSON(decompress(plain)).decode()
        yield record
        if "end" in record:
            check(not stream.read(1), "Trailing records")
            return
        i += 1


def catalog(db):
    result = {}
    for item in db.list_collections():
        name = item["name"]
        if name == "footbo_runtime" or name.startswith("system."):
            continue
        check(item["type"] == "collection" and not item.get("options"), "Unsupported collection options")
        result[name] = [dict(index) for index in db[name].list_indexes() if index["name"] != "_id_"]
    check("users" in result and "games" in result, "Not a Footbolink database")
    return result


def read_rows(db, names, session=None):
    for name in sorted(names):
        for doc in db[name].find({}, session=session).sort("_id", 1):
            yield {"collection": name, "doc": doc}


def fingerprint(rows):
    digest = sha256()
    for row in rows:
        digest.update(BSON.encode(row))
    return digest.hexdigest()


def snapshot(db, created):
    indexes = catalog(db)
    replica = bool(db.command("hello").get("setName"))
    yield {"source": db.name, "at": created, "indexes": indexes, "snapshot": replica}
    count, digest = 0, sha256()
    ctx = db.client.start_session(snapshot=True) if replica else nullcontext()
    with ctx as session:
        for record in read_rows(db, indexes, session):
            digest.update(BSON.encode(record))
            count += 1
            yield record
    check(catalog(db) == indexes, "Schema changed during backup")
    if not replica:
        # Standalone has no cross-collection snapshot. Publish only two matching reads.
        check(fingerprint(read_rows(db, indexes)) == digest.hexdigest(), "Database changed during backup")
    yield {"end": count, "digest": digest.hexdigest()}


def verify(stream, key):
    rows = open_records(stream, key)
    info = next(rows)
    count, digest = 0, sha256()
    for row in rows:
        if "end" in row:
            check(row["end"] == count and digest.hexdigest() == row["digest"], "Incorrect archive totals")
            info.update(row)
        else:
            check(row["collection"] in info["indexes"] and "_id" in row["doc"], "Invalid document")
            count += 1
            digest.update(BSON.encode(row))
    check("end" in info, "Incomplete archive")
    return info


def backup(db, directory: Path, key):
    created = datetime.now(UTC)
    path = directory / created.strftime("football-%Y%m%dT%H%M%S%fZ.fbk")
    with NamedTemporaryFile(dir=directory, prefix=".writing-", delete=False) as stream:
        tmp = Path(stream.name)
        try:
            seal(stream, key, snapshot(db, created))
            stream.flush()
            fsync(stream.fileno())
            verify(stream, key)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
    return path


def restore(target, path: Path, key):
    """No drop, overwrite, in-place repair, index downgrade or automatic cut-over."""
    check(target.name.startswith("restore_") and not target.list_collection_names(), "Need an empty restore_* database")
    with path.open("rb") as stream:
        info = verify(stream, key)
        check(target.name != info["source"], "Source and target must differ")
        for name in info["indexes"]:
            target.create_collection(name)
        batches, buffered = {}, 0
        for row in open_records(stream, key):
            if "doc" not in row:
                continue
            batches.setdefault(row["collection"], []).append(row["doc"])
            buffered += len(BSON.encode(row))
            if buffered >= 4_000_000:
                for name, docs in batches.items():
                    target[name].insert_many(docs)
                batches, buffered = {}, 0
        for name, docs in batches.items():
            target[name].insert_many(docs)
        check(fingerprint(read_rows(target, info["indexes"])) == info["digest"], "Restored content mismatch")
        for name, indexes in info["indexes"].items():
            for spec in indexes:
                options = {k: v for k, v in spec.items() if k not in ("v", "key", "ns")}
                target[name].create_indexes([IndexModel(list(spec["key"].items()), **options)])
        check(catalog(target) == info["indexes"], "Restored index mismatch")
        return info["end"]
