"""Player privacy and roster masking service (Игрок N)."""

from bson import ObjectId

from app.footbolink import profiles
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.users import UserRepository
from app.services.community import Audience, adult, paired

VALID_POSITIONS: tuple[str, ...] = ("GK", "DEF", "MID", "FWD")
VALID_FEET: tuple[str, ...] = ("right", "left", "both")


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _extract_viewer_oid(viewer: dict | None) -> ObjectId | None:
    if not isinstance(viewer, dict):
        return None
    if not bool(viewer.get("is_active", True)):
        return None
    return _to_object_id(viewer.get("_id") or viewer.get("id"))


async def get_visible_user_ids(
    db,
    viewer: dict | None,
    target_user_ids: list[ObjectId],
) -> set[ObjectId]:
    """Return subset of ``target_user_ids`` whose real profile data ``viewer`` may see."""
    target_oids: list[ObjectId] = []
    seen: set[ObjectId] = set()
    for uid in target_user_ids or []:
        oid = _to_object_id(uid)
        if oid is not None and oid not in seen:
            seen.add(oid)
            target_oids.append(oid)

    if not target_oids or viewer is None or not bool(viewer.get("is_active", True)):
        return set()

    if bool(viewer.get("is_super_admin")):
        return set(target_oids)

    viewer_oid = _extract_viewer_oid(viewer)
    if viewer_oid is None:
        return set()

    visible: set[ObjectId] = set()
    candidates: list[ObjectId] = []
    for oid in target_oids:
        if oid == viewer_oid:
            visible.add(oid)
        else:
            candidates.append(oid)

    if candidates:
        viewer_club_ids = await ClubMembershipRepository(db).list_active_club_ids_for_user(
            viewer_oid
        )
        if viewer_club_ids:
            active_clubs = await ClubRepository(db).list_by_ids(
                list(viewer_club_ids), active_only=True
            )
            active_club_ids = [c["_id"] for c in active_clubs if "_id" in c]
            if active_club_ids:
                cursor = db.club_memberships.find(
                    {
                        "club_id": {"$in": active_club_ids},
                        "user_id": {"$in": candidates},
                        "status": "active",
                    }
                )
                async for doc in cursor:
                    uid = _to_object_id(doc.get("user_id"))
                    if uid is not None:
                        visible.add(uid)

    return visible


async def can_view_user_profile(
    db,
    viewer: dict | None,
    target_user_id: ObjectId | str,
) -> tuple[bool, list[ObjectId]]:
    """Return ``(allowed, shared_club_ids)`` for ``viewer`` inspecting ``target_user_id``."""
    target_oid = _to_object_id(target_user_id)
    viewer_oid = _extract_viewer_oid(viewer)
    if viewer_oid is None or target_oid is None:
        return False, []

    if viewer_oid != target_oid:
        accounts = await UserRepository(db).list_by_ids([viewer_oid, target_oid])
        if any({viewer_oid, target_oid}.intersection(account.get("community_blocks", [])) for account in accounts):
            return False, []

    raw_shared_club_ids = await ClubMembershipRepository(db).get_shared_club_ids(
        viewer_oid, target_oid
    )
    active_clubs = (
        await ClubRepository(db).list_by_ids(raw_shared_club_ids, active_only=True)
        if raw_shared_club_ids
        else []
    )
    shared_club_ids = [club["_id"] for club in active_clubs if "_id" in club]
    allowed = (
        viewer_oid == target_oid
        or bool(viewer and viewer.get("is_super_admin"))
        or len(shared_club_ids) > 0
    )
    return allowed, shared_club_ids


def serialize_public_profile(user_doc: dict, shared_clubs: list[dict]) -> dict:
    """Serialize a user's club-mate visible profile without any sensitive or contact fields."""
    uid = str(user_doc["_id"]) if "_id" in user_doc else str(user_doc.get("id", ""))
    return {
        "id": uid,
        "display_name": user_doc.get("display_name") or "",
        "first_name": user_doc.get("first_name") or "",
        "last_name": user_doc.get("last_name"),
        "avatar_url": user_doc.get("avatar_url"),
        "city": user_doc.get("city"),
        "bio": user_doc.get("bio"),
        **profiles(user_doc),
        "shared_clubs": [dict(c) for c in (shared_clubs or [])],
    }


def _masked_participant(
    pid: str,
    ptype: str,
    idx: int,
    p_status: str,
    p_position: int,
) -> dict:
    return {
        "id": pid,
        "type": ptype,
        "user_id": None,
        "added_by_user_id": None,
        "display_name": f"Игрок {idx}",
        "is_masked": True,
        "primary_position": None,
        "secondary_positions": [],
        "avatar_url": None,
        "status": p_status,
        "position": p_position,
    }


async def _call_names(db, games, participants, viewer, visible_ids):
    """Only the author still managing the converted game may recognise a joined reply."""
    actor = _extract_viewer_oid(viewer)
    if not actor:
        return {}
    sources = {}
    for game in games:
        source = game.get("source_key") or ""
        if source.startswith("call:") and _to_object_id(game.get("created_by")) == actor:
            call_id = _to_object_id(source[5:])
            if call_id:
                sources[call_id] = game["_id"]
    if not sources:
        return {}
    wanted = {
        (p["game_id"], p["user_id"]) for p in participants
        if p.get("type") == "player" and p.get("user_id") and p["user_id"] not in visible_ids
        and p.get("status") in ("confirmed", "reserve")
    }
    if not wanted:
        return {}
    # Replies close before kickoff, but a joined player's name is needed through settlement.
    query = {
        "_id": {"$in": list(sources)},
        "owner": actor,
        "hidden": {"$ne": True},
        "cancelled": {"$ne": True},
    }
    joined = {}
    async for call in db.calls.find(query, {"game": 1, "responses": 1, "owner": 1, "club": 1}):
        gid = sources[call["_id"]]
        if call.get("game") != gid:
            continue
        for uid, reply in call["responses"].items():
            key = (gid, _to_object_id(uid))
            if reply["state"] == "joined" and key in wanted:
                joined[key] = call
    if not joined:
        return {}
    audience = Audience(db)
    await audience.load({actor} | {uid for _, uid in joined})
    owner = audience.users[actor]
    names = {}
    for key, call in joined.items():
        person = audience.users[key[1]]
        if paired(owner, person) and adult(person) and audience.visible(person, call):
            alias = (person.get("community") or {}).get("alias")
            if alias:
                names[key] = alias
    return names


async def serialize_roster_for_viewer(
    db,
    participants: list[dict],
    viewer: dict | None,
    users_by_id: dict[ObjectId, dict] | None = None,
    *,
    games=(),
) -> list[dict]:
    """Serialize game participants for ``viewer``, masking hidden players and their friends."""
    if not participants:
        return []

    target_user_ids: list[ObjectId] = []
    for p in participants:
        ptype = p.get("type", "player")
        owner_raw = p.get("added_by_user_id") if ptype == "friend" else p.get("user_id")
        owner_oid = _to_object_id(owner_raw)
        if owner_oid is not None:
            target_user_ids.append(owner_oid)
        if ptype != "friend":
            added_by_oid = _to_object_id(p.get("added_by_user_id"))
            if added_by_oid is not None:
                target_user_ids.append(added_by_oid)

    visible_ids = await get_visible_user_ids(db, viewer, target_user_ids)

    users_map: dict[ObjectId, dict] = {}
    if users_by_id is not None:
        for k, doc in users_by_id.items():
            oid = _to_object_id(k)
            if oid is not None:
                users_map[oid] = doc
    else:
        visible_player_oids: list[ObjectId] = []
        seen_player_oids: set[ObjectId] = set()
        for p in participants:
            if p.get("type", "player") == "friend":
                continue
            player_oid = _to_object_id(p.get("user_id"))
            if (
                player_oid is not None
                and player_oid in visible_ids
                and player_oid not in seen_player_oids
            ):
                seen_player_oids.add(player_oid)
                visible_player_oids.append(player_oid)
        if visible_player_oids:
            docs = await UserRepository(db).list_by_ids(visible_player_oids)
            users_map = {doc["_id"]: doc for doc in docs if "_id" in doc}

    result: list[dict] = []
    aliases = await _call_names(db, games, participants, viewer, visible_ids)
    # Keep pseudonym numbers local to each game when serializing a whole page.
    positions = {}
    for p in participants:
        game_id = p.get("game_id")
        idx = positions[game_id] = positions.get(game_id, 0) + 1
        ptype = p.get("type", "player")
        pid = str(p["_id"]) if "_id" in p else str(p.get("id", ""))
        p_status = p.get("status", "confirmed")
        p_position = p.get("position", 0)

        if ptype == "friend":
            inviter_oid = _to_object_id(p.get("added_by_user_id"))
            if inviter_oid is None or inviter_oid not in visible_ids:
                result.append(_masked_participant(pid, ptype, idx, p_status, p_position))
            else:
                result.append(
                    {
                        "id": pid,
                        "type": ptype,
                        "user_id": None,
                        "added_by_user_id": str(inviter_oid),
                        "display_name": p.get("display_name") or "",
                        "is_masked": False,
                        "primary_position": None,
                        "secondary_positions": [],
                        "avatar_url": None,
                        "status": p_status,
                        "position": p_position,
                    }
                )
        else:
            player_oid = _to_object_id(p.get("user_id"))
            if player_oid is None or player_oid not in visible_ids:
                masked = _masked_participant(pid, ptype, idx, p_status, p_position)
                if ptype == "player" and (alias := aliases.get((game_id, player_oid))):
                    masked["display_name"] = alias
                result.append(masked)
            else:
                user_doc = users_map.get(player_oid) or {}
                raw_player = (
                    user_doc.get("player_profile")
                    if isinstance(user_doc.get("player_profile"), dict)
                    else {}
                )
                added_by_oid = _to_object_id(p.get("added_by_user_id"))
                visible_added_by = (
                    str(added_by_oid)
                    if added_by_oid is not None and added_by_oid in visible_ids
                    else None
                )
                result.append(
                    {
                        "id": pid,
                        "type": ptype,
                        "user_id": str(player_oid),
                        "added_by_user_id": visible_added_by,
                        "display_name": user_doc.get("display_name")
                        or p.get("display_name")
                        or "",
                        "is_masked": False,
                        "primary_position": raw_player.get("primary_position"),
                        "secondary_positions": list(
                            raw_player.get("secondary_positions") or []
                        ),
                        "avatar_url": user_doc.get("avatar_url"),
                        "status": p_status,
                        "position": p_position,
                    }
                )

    return result
