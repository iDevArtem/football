# Multi-Organizer Games, Hybrid Inline/Group Publishing & Privacy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow any Telegram or Mini App user to create and manage their own football matches with co-organizers, ownership transfer, private-by-default visibility, personal payment/location defaults, and hybrid publishing (Telegram Inline Mode without adding the bot to a group, plus optional bot-in-group without admin rights).

**Architecture:** Introduce a single authorization source of truth (`app/services/permissions.py`) and chat-isolation verifier (`app/services/chat_access.py`) consumed by both `aiogram` handlers and `FastAPI` routers. Extend existing `games`, `users`, and `chats` collections in-place for backward compatibility, unify group and inline card updates in `update_game_message()`, and update the React Mini App with deep-linking, game creation, inline sharing, and organizer management.

**Tech Stack:** Python 3.12, aiogram 3.13, FastAPI, PyMongo Async (MongoDB 8.0), pytest + pytest-asyncio + httpx, React + TypeScript + Vite (Telegram Mini App).

**Spec:** `docs/superpowers/specs/2026-12-05-multi-organizer-games-design.md`

## Global Constraints

- Backward compatibility: existing `games` documents without `co_organizers`, `is_public`, or `inline_messages` must default to `[]`, `False`, and `[]` respectively.
- Telegram `callback_data` hard limit: every inline keyboard callback string MUST be `<= 64` bytes (use short prefixes `oa:`, `or:`, `ot:`, `oc:` with `<game_id>:<telegram_id>`).
- Limits from spec: `max_active_games_per_user = 5` (exempt for super-admins), `max_co_organizers_per_game = 5`.
- Bot in groups MUST NOT require group administrator privileges; deleting `/new_game` remains best-effort via `delete_message_safely`.
- Regular users MUST NEVER overwrite global `db.settings["default_payment_details"]` or `db.settings["default_location"]`; regular users get NO fallback to global card details.
- Existing REST API URL prefixes (`/api/games`, `/api/admin`) stay unchanged for compatibility.
- Super-admin check in FastAPI supports both `user_id in settings.admin_ids` and signed JWT `user.get("role") == "admin"` (preserving existing test fixtures and signed admin JWTs).

## Review Focus

1. Inline callback with `callback.message is None` when an organizer taps `⚙️ Управление` before starting DM with the bot → must not raise `AttributeError`; must store `PENDING_PRIVATE_ACTIONS` and reply with a `/start` alert (pinned in Task 7).
2. Dead/deleted inline message raising `MESSAGE_ID_INVALID` during `update_game_message()` → must prune the stale `inline_message_id` from `games.inline_messages` while still updating remaining group and inline cards (pinned in Task 6).
3. Regular organizer viewing `GET /api/games/{id}` before payment collection or starting payment collection with their own card → must never see global super-admin card details and must never overwrite another organizer's saved card (pinned in Task 4).
4. User who left/was kicked from a group sending `POST /api/admin/games/{id}/publish` with a previously cached `chat_id` → must return `403 Forbidden` and remove `user_id` from `chats.member_ids` (pinned in Task 3 & Task 4).
5. Two different organizers running two active games in the same group chat → `/game_settings` from Organizer A opens Organizer A's game, and from Organizer B opens Organizer B's game (pinned in Task 7).

---

## File Structure

- **Create:**
  - `app/services/permissions.py` — centralized role/ownership/visibility helpers.
  - `app/services/chat_access.py` — isolated "My groups" listing and `getChatMember` publish verification.
  - `frontend/src/components/CreateGameModal.tsx` — game creation modal for any authenticated user.
  - `frontend/src/components/OrganizersModal.tsx` — co-organizer and ownership-transfer modal for game owners.
  - `tests/test_permissions.py` — unit tests for permissions, repo methods, and chat access isolation.
  - `tests/test_api_multi_organizer.py` — FastAPI integration tests for multi-organizer permissions, privacy, and personal cards.
  - `tests/test_bot_multi_organizer.py` — aiogram tests for `/new_game`, `/my_games`, Inline Mode, `update_game_message`, co-organizers, and group isolation.
- **Modify:**
  - `app/config/settings.py` — add `max_active_games_per_user`, `max_co_organizers_per_game`.
  - `app/db/mongo.py` — add indexes on `games` and `chats`.
  - `app/repositories/games.py`, `app/repositories/users.py`, `app/repositories/chats.py` — new fields and query/mutation methods.
  - `app/api/dependencies.py` — add `require_game_manager`, `require_game_owner`.
  - `app/api/routers/admin.py`, `app/api/routers/games.py` — per-game auth, privacy scopes, co-organizer endpoints, personal payment details, chat isolation.
  - `app/bot/keyboards.py` — `⚙️ Управление` on active cards, inline share button, public toggle, organizer/transfer/`/my_games` keyboards.
  - `app/bot/handlers.py` — open `/new_game`, `/my_games`, inline query/chosen result/lazy capture, unified `update_game_message`, per-game auth, co-organizer callbacks, multi-manager payment notifications.
  - `frontend/src/hooks/useTelegram.ts`, `frontend/src/App.tsx`, `frontend/src/pages/PublicSchedule.tsx`, `frontend/src/pages/CabinetPage.tsx`, `frontend/src/components/AdminControls.tsx`.
  - `README.md` — document `@BotFather` `/setinline` + `/setinlinefeedback` (100%) setup and multi-organizer usage.

---

### Task 1: Settings, MongoDB Indexes, and Centralized Permissions

**Files:**
- Create: `app/services/permissions.py`
- Modify: `app/config/settings.py:5-27`
- Modify: `app/db/mongo.py:42-54`
- Test: `tests/test_permissions.py`

**Interfaces:**
- Consumes: `app.config.settings.get_settings`
- Produces:
  - `Settings.max_active_games_per_user: int = 5`
  - `Settings.max_co_organizers_per_game: int = 5`
  - `app/services/permissions.py`:
    - `is_super_admin(user_id: int, *, user_role: str | None = None) -> bool`
    - `is_game_owner(user_id: int, game: dict | None) -> bool`
    - `is_co_organizer(user_id: int, game: dict | None) -> bool`
    - `can_manage_game(user_id: int, game: dict | None, *, user_role: str | None = None) -> bool`
    - `can_manage_organizers(user_id: int, game: dict | None, *, user_role: str | None = None) -> bool`
    - `get_game_manager_ids(game: dict | None) -> list[int]`

- [ ] **Step 1: Write failing tests for permissions, settings defaults, and indexes**

Create `tests/test_permissions.py`:

```python
import pytest
from unittest.mock import AsyncMock, MagicMock

from app.config.settings import get_settings
from app.db.mongo import create_indexes
from app.services.permissions import (
    can_manage_game,
    can_manage_organizers,
    get_game_manager_ids,
    is_co_organizer,
    is_game_owner,
    is_super_admin,
)


def test_settings_multi_organizer_defaults():
    s = get_settings()
    assert s.max_active_games_per_user == 5
    assert s.max_co_organizers_per_game == 5


def test_permissions_matrix(monkeypatch):
    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900, 901")
    get_settings.cache_clear()
    game = {"created_by": 100, "co_organizers": [200, 201]}

    assert is_super_admin(900) is True
    assert is_super_admin(100) is False
    assert is_super_admin(100, user_role="admin") is True

    assert is_game_owner(100, game) is True
    assert is_game_owner(200, game) is False

    assert is_co_organizer(200, game) is True
    assert is_co_organizer(100, game) is False

    assert can_manage_game(100, game) is True
    assert can_manage_game(200, game) is True
    assert can_manage_game(900, game) is True
    assert can_manage_game(300, game) is False
    assert can_manage_game(300, game, user_role="admin") is True

    assert can_manage_organizers(100, game) is True
    assert can_manage_organizers(200, game) is False
    assert can_manage_organizers(900, game) is True
    assert can_manage_organizers(300, game) is False


def test_get_game_manager_ids_deduplicates_and_handles_legacy():
    assert get_game_manager_ids({"created_by": 100, "co_organizers": [200, 100, 201, 200]}) == [100, 200, 201]
    assert get_game_manager_ids({"created_by": 100}) == [100]
    assert get_game_manager_ids(None) == []


@pytest.mark.asyncio
async def test_create_indexes_includes_multi_organizer_indexes():
    db = MagicMock()
    for coll in ("users", "chats", "games", "participants", "payments"):
        getattr(db, coll).create_index = AsyncMock()

    await create_indexes(db)

    game_calls = [call.args[0] for call in db.games.create_index.await_args_list]
    assert [("created_by", 1), ("status", 1)] in game_calls
    assert [("co_organizers", 1), ("status", 1)] in game_calls
    assert [("is_public", 1), ("status", 1), ("start_at", -1)] in game_calls
    assert "inline_messages.inline_message_id" in game_calls

    chat_calls = [call.args[0] for call in db.chats.create_index.await_args_list]
    assert "member_ids" in chat_calls
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_permissions.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.permissions'`.

- [ ] **Step 3: Implement `Settings` fields, `create_indexes`, and `app/services/permissions.py`**

1. In `app/config/settings.py`, add `max_active_games_per_user: int = 5` and `max_co_organizers_per_game: int = 5` to `Settings`.
2. In `app/db/mongo.py` inside `create_indexes(db)`, add the 4 new `db.games.create_index(...)` calls and `await db.chats.create_index("member_ids")`.
3. Create `app/services/permissions.py` implementing all 6 functions listed in **Interfaces** (guarding `game is None` and missing `co_organizers` cleanly).

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_permissions.py -v`
Expected: PASS (4 passed).

- [ ] **Step 5: Commit**

```bash
git add app/config/settings.py app/db/mongo.py app/services/permissions.py tests/test_permissions.py
git commit -m "feat: add multi-organizer settings, indexes, and permissions service"
```

---

### Task 2: Repository Extensions (`GameRepository`, `UserRepository`, `ChatRepository`)

**Files:**
- Modify: `app/repositories/games.py:20-140,340-362`
- Modify: `app/repositories/users.py:1-27`
- Modify: `app/repositories/chats.py:1-35`
- Test: `tests/test_permissions.py` (append repository tests)

**Interfaces:**
- Consumes: `ACTIVE_STATUSES` from `app.repositories.games`
- Produces:
  - `GameRepository`:
    - `create_game(..., is_public: bool = False)` — initializes `co_organizers: []`, `is_public: bool`, `inline_messages: []`.
    - `count_active_by_owner(user_id: int) -> int`
    - `list_active_public() -> list[dict]`
    - `list_active_by_manager(user_id: int, limit: int = 20) -> list[dict]`
    - `list_active_by_user(user_id: int, participant_game_ids: list[ObjectId]) -> list[dict]`
    - `get_manageable_for_chat_by_user(chat_id: int, user_id: int, *, is_super_admin: bool = False) -> dict | None`
    - `get_latest_manageable_by_user(user_id: int, *, is_super_admin: bool = False) -> dict | None`
    - `add_inline_message(game_id: str, inline_message_id: str, shared_by: int) -> None`
    - `remove_inline_message(game_id: str, inline_message_id: str) -> None`
    - `set_public(game_id: str, is_public: bool) -> bool`
    - `add_co_organizer(game_id: str, telegram_id: int) -> bool`
    - `remove_co_organizer(game_id: str, telegram_id: int) -> bool`
    - `transfer_ownership(game_id: str, new_owner_telegram_id: int) -> dict | None`
  - `UserRepository`:
    - `get_default_payment_details(telegram_id: int) -> dict` (returns `{"card_number": "", "recipient": ""}` if unset)
    - `set_default_payment_details(telegram_id: int, card_number: str, recipient: str) -> None`
    - `get_default_location(telegram_id: int) -> dict | None`
    - `set_default_location(telegram_id: int, *, title: str, address: str, latitude: float, longitude: float) -> None`
  - `ChatRepository`:
    - `upsert_chat(chat_id: int, title: str, chat_type: str, added_by: int | None = None) -> dict` (uses `$addToSet` on `member_ids` when `added_by` is provided and sets `added_by`)
    - `add_member(chat_id: int, user_id: int) -> None`
    - `remove_member(chat_id: int, user_id: int) -> None`
    - `list_candidate_chats_for_user(user_id: int) -> list[dict]`

- [ ] **Step 1: Write failing repository tests**

Append tests to `tests/test_permissions.py` covering:
- `test_game_repo_create_sets_multi_organizer_fields`: verifies `co_organizers == []`, `is_public == False` (and `True` when passed), `inline_messages == []`.
- `test_game_repo_inline_message_dedup_and_remove`: `add_inline_message` uses filter `{"_id": ObjectId(game_id), "inline_messages.inline_message_id": {"$ne": inline_message_id}}` with `$push`, and `remove_inline_message` uses `$pull`.
- `test_game_repo_transfer_ownership_keeps_old_owner_as_co_organizer`: starting from `{"_id": oid, "created_by": 100, "co_organizers": [200, 300]}`, `transfer_ownership(str(oid), 200)` updates `created_by = 200` and `co_organizers = [300, 100]` (deduplicated, `200` removed, `100` added).
- `test_game_repo_get_manageable_for_chat_by_user_filters_by_manager`: when `is_super_admin=False`, filter includes `{"$or": [{"created_by": 100}, {"co_organizers": 100}]}`; when `is_super_admin=True`, no `$or` manager restriction.
- `test_user_repo_personal_payment_and_location`: `get_default_payment_details` returns empty dict when missing, `set_default_payment_details` updates `default_payment_details` with `upsert=True`, `get_default_location` / `set_default_location` read/write `default_location`.
- `test_chat_repo_member_tracking_and_candidates`: `upsert_chat(..., added_by=100)` sets `added_by` and `$addToSet` `member_ids: 100`; `add_member` / `remove_member` use `$addToSet` / `$pull`; `list_candidate_chats_for_user(100)` queries `{"is_active": True, "$or": [{"added_by": 100}, {"member_ids": 100}]}`.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_permissions.py -v`
Expected: FAIL with `AttributeError` / `TypeError` for missing repository methods.

- [ ] **Step 3: Implement repository methods in `games.py`, `users.py`, and `chats.py`**

Implement the exact signatures in **Interfaces**:
- In `GameRepository.add_co_organizer`: check `game.get("created_by") != telegram_id` and use `$addToSet` on `co_organizers`.
- In `GameRepository.transfer_ownership`: fetch `game`, compute new `co_organizers = [uid for uid in game.get("co_organizers", []) if uid != new_owner_telegram_id]` and append old `created_by` if present and `!= new_owner_telegram_id`, `$set` both `created_by` and `co_organizers`, return updated document.
- In `UserRepository.set_default_payment_details` / `set_default_location`: update `{"telegram_id": telegram_id}` with `$set` + `upsert=True` (so it works even if user doc wasn't inserted yet).
- Preserve `ChatRepository.upsert_chat(chat_id, title, chat_type)` signature backward compatibility by making `added_by: int | None = None` optional.

- [ ] **Step 4: Run tests to verify pass (including existing repo tests)**

Run: `./.venv/bin/pytest tests/test_permissions.py tests/test_chats_repo.py tests/test_games_multigroup.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/repositories/games.py app/repositories/users.py app/repositories/chats.py tests/test_permissions.py
git commit -m "feat: extend game, user, and chat repositories for multi-organizer support"
```

---

### Task 3: Chat Access Isolation Service (`app/services/chat_access.py`)

**Files:**
- Create: `app/services/chat_access.py`
- Test: `tests/test_permissions.py` (append chat access tests)

**Interfaces:**
- Consumes: `ChatRepository`, `is_super_admin` from `app.services.permissions`
- Produces:
  - `ALLOWED_MEMBER_STATUSES = {"creator", "administrator", "member"}`
  - `list_accessible_chats(bot, db, user_id: int, *, user_role: str | None = None) -> list[dict]`
  - `verify_user_can_publish_to_chat(bot, db, user_id: int, chat_id: int, *, user_role: str | None = None) -> bool`

- [ ] **Step 1: Write failing tests for chat isolation and stale membership cleanup (pins Review Focus #4)**

Append tests to `tests/test_permissions.py`:
- `test_list_accessible_chats_super_admin_returns_all_active`: super-admin gets all active chats without calling `get_chat_member`.
- `test_list_accessible_chats_filters_left_and_prunes_member`: candidate chats `[-1001, -1002, -1003]`:
  - `-1001` returns member with `status="member"` → included;
  - `-1002` returns member with `status="left"` → excluded AND `chat_repo.remove_member(-1002, 100)` called;
  - `-1003` raises `TelegramForbiddenError` → excluded AND `chat_repo.set_active_status(-1003, False)` called.
- `test_list_accessible_chats_allows_restricted_member_when_is_member_true`: `status="restricted", is_member=True` → included; `status="restricted", is_member=False` → excluded and pruned.
- `test_verify_user_can_publish_to_chat_rejects_kicked_user`: returns `False` and calls `remove_member` when `get_chat_member` returns `status="kicked"`; returns `False` when chat is inactive/missing.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_permissions.py -k "accessible_chats or publish_to_chat" -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.chat_access'`.

- [ ] **Step 3: Implement `app/services/chat_access.py`**

Implement `list_accessible_chats` and `verify_user_can_publish_to_chat`:
- When `bot is None`: return candidate chats for `list_accessible_chats` only if `is_super_admin`, else `[]` (fail-closed when bot cannot verify membership); for `verify_user_can_publish_to_chat`, return `True` for super-admin on active chat, else `False` when `bot is None`.
- Handle `TelegramForbiddenError` and `TelegramBadRequest` containing `"chat not found"` / `"bot was kicked"` / `"bot is not a member"` by calling `chat_repo.set_active_status(chat_id, False)`.
- Handle `TelegramBadRequest` containing `"user not found"` / `"PARTICIPANT_ID_INVALID"` or statuses `"left"`, `"kicked"`, or `"restricted"` with `not getattr(member, "is_member", False)` by calling `chat_repo.remove_member(chat_id, user_id)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `./.venv/bin/pytest tests/test_permissions.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/services/chat_access.py tests/test_permissions.py
git commit -m "feat: add chat access isolation service with getChatMember verification"
```

---

### Task 4: FastAPI Authorization, Privacy Scopes, Co-Organizers & Personal Cards

**Files:**
- Modify: `app/api/dependencies.py:50-56`
- Modify: `app/api/routers/admin.py:1-563`
- Modify: `app/api/routers/games.py:82-183,425-533`
- Test: `tests/test_api_multi_organizer.py`

**Interfaces:**
- Consumes: `app.services.permissions.*`, `app.services.chat_access.*`, Task 2 repo methods.
- Produces:
  - `app/api/dependencies.py`:
    - `require_game_manager(game_id: str, user: dict = Depends(get_current_user)) -> tuple[dict, dict]` (returns `(user, game)`)
    - `require_game_owner(game_id: str, user: dict = Depends(get_current_user)) -> tuple[dict, dict]` (returns `(user, game)`)
  - `app/api/routers/admin.py` (prefix `/api/admin`):
    - `POST /games` (`Depends(get_current_user)`, accepts `is_public: bool = False`, returns `400` on active-game limit)
    - `PATCH /games/{game_id}` (`require_game_manager`, supports `is_public: Optional[bool]`)
    - `POST /games/{game_id}/{cancel,friends/toggle,start,finish,close,payment/start,participants/guest,publish}` & `PATCH /games/{game_id}/participants/{participant_id}` (`require_game_manager`)
    - `GET /chats` (`Depends(get_current_user)` → `list_accessible_chats`)
    - `POST /games/{game_id}/co-organizers` (`require_game_owner`, body `{"telegram_id": int}`)
    - `DELETE /games/{game_id}/co-organizers/{telegram_id}` (`require_game_owner`)
    - `POST /games/{game_id}/transfer-ownership` (`require_game_owner`, body `{"new_owner_telegram_id": int}`)
  - `app/api/routers/games.py` (prefix `/api/games`):
    - `GET ""` with `scope: Literal["public", "my", "all"] | None = None` and `user = Depends(get_optional_user)`
    - `GET "/{game_id}"` with `user = Depends(get_optional_user)` returning `created_by`, `co_organizers`, `is_public`, `can_manage`, `is_owner`, and gated `payment_details`
    - `POST "/{game_id}/payment/status"` using `can_manage_game`

- [ ] **Step 1: Write failing API tests (pins Review Focus #3 & #4)**

Create `tests/test_api_multi_organizer.py` with tests:
- `test_regular_user_can_create_game_and_hits_active_limit`: user 100 creates game (`is_public=False`) → 200; when `count_active_by_owner` returns 5 → `400`.
- `test_non_manager_gets_403_on_manage_endpoints`: user 300 calling `PATCH /api/admin/games/{id}`, `POST /cancel`, `POST /finish`, `POST /payment/start` on user 100's game → `403`.
- `test_owner_and_co_organizer_permissions_split`:
  - co-organizer 200 can `PATCH /api/admin/games/{id}` (200) and mark `not_played` on `/api/games/{id}/payment/status` (200);
  - co-organizer 200 calling `POST /co-organizers` or `POST /transfer-ownership` → `403`;
  - owner 100 calling `POST /co-organizers` with `telegram_id=205` → `200`; with `telegram_id=100` (self) → `400`; when already 5 co-organizers → `400`;
  - owner 100 calling `POST /transfer-ownership` with `new_owner_telegram_id=200` → `200`.
- `test_games_list_scopes_public_my_all`:
  - `GET /api/games?scope=public` returns only `is_public=True` games;
  - `GET /api/games?scope=my` without auth → `401`; with user 100 token → returns games where 100 is owner/co-organizer/participant;
  - `GET /api/games?scope=all` with player token → `403`; with admin token → `200`.
- `test_game_detail_flags_and_private_card_isolation`:
  - Before `payment_collection`: regular player gets `can_manage=False, is_owner=False, payment_details={"card_number": "", "recipient": ""}`;
  - Regular owner gets `can_manage=True, is_owner=True` and their OWN `users.default_payment_details` (NOT global `db.settings`);
  - Starting payment as regular owner saves card to `UserRepository.set_default_payment_details`, NOT `SettingsRepository.set_default_payment_details`.
- `test_publish_rejects_foreign_chat_with_403`: `verify_user_can_publish_to_chat` returns `False` → `POST /api/admin/games/{id}/publish` returns `403` and does not send messages.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_api_multi_organizer.py -v`
Expected: FAIL (403 on regular user create, missing endpoints, missing `can_manage` fields).

- [ ] **Step 3: Implement API dependencies and router updates**

1. `app/api/dependencies.py`: implement `require_game_manager` and `require_game_owner` (validating `ObjectId(game_id)` → 400, fetching via `GameRepository(get_db()).get(game_id)` → 404, checking `can_manage_game` / `can_manage_organizers` with `user_role=user.get("role")` → 403).
2. `app/api/routers/admin.py`:
   - Remove `dependencies=[Depends(require_admin)]` from `router = APIRouter(tags=["admin"])`.
   - Wire each endpoint per **Interfaces** above.
   - In `create_game`: check `count_active_by_owner` when not `is_super_admin`, load personal default location (`UserRepository.get_default_location`) falling back to `SettingsRepository.get_default_location()`, pass `is_public=req.is_public`.
   - In `start_payment`: read default card from `UserRepository.get_default_payment_details(uid)` (fallback to `SettingsRepository.get_default_payment_details()` ONLY if `is_super_admin`), and when `card_number` is supplied save via `UserRepository.set_default_payment_details(uid, card_number, card_recipient)` (and only also update `SettingsRepository` if `is_super_admin`).
   - In `list_chats` & `publish_game`: use `list_accessible_chats` and `verify_user_can_publish_to_chat`.
3. `app/api/routers/games.py`:
   - Update `serialize_game(game, confirmed_count, reserve_count=0, *, user: dict | None = None)` to include `created_by`, `co_organizers`, `is_public`, `can_manage`, `is_owner`.
   - Implement `scope` handling in `list_games`:
     - `scope == "public"` → `game_repo.list_active_public()`
     - `scope == "my"` → require `user` (401), query user's participant game IDs (`db.participants.distinct("game_id", {"telegram_id": uid, "type": "player", "status": {"$in": ["confirmed", "reserve"]}})`), call `game_repo.list_active_by_user(uid, participant_game_ids)`
     - `scope == "all"` → require `user` and `is_super_admin` (403), call `game_repo.list_active_games()`
     - `scope is None` → if `user` is super-admin call `list_active_games()`; if `user` is regular merge `list_active_public()` + `list_active_by_user(...)`; if anonymous call `list_active_public()`.
   - Update `get_game_detail` with `user = Depends(get_optional_user)` and private `payment_details` gating.
   - Update `update_payment_status` to compute `is_manager = can_manage_game(user["telegram_id"], game, user_role=user.get("role"))`.

- [ ] **Step 4: Run new API tests**

Run: `./.venv/bin/pytest tests/test_api_multi_organizer.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/dependencies.py app/api/routers/admin.py app/api/routers/games.py tests/test_api_multi_organizer.py
git commit -m "feat: switch FastAPI routes to per-game ownership, privacy scopes, and chat isolation"
```

---

### Task 5: Telegram Bot Keyboards for Hybrid Inline Mode, Visibility & Co-Organizers

**Files:**
- Modify: `app/bot/keyboards.py:1-159`
- Test: `tests/test_keyboards.py`

**Interfaces:**
- Consumes: `aiogram.types.SwitchInlineQueryChosenChat`
- Produces in `app/bot/keyboards.py`:
  - `game_keyboard(game_id: str, friends_allowed: bool, status: str = "registration_open", location: dict | None = None) -> InlineKeyboardMarkup | None` — appends `[InlineKeyboardButton(text="⚙️ Управление", callback_data=f"admin:{game_id}:settings")]` for every status except `"cancelled"` and `"closed"`.
  - `admin_game_keyboard(game_id: str, *, friends_allowed: bool, status: str, is_public: bool = False, can_manage_orgs: bool = False) -> InlineKeyboardMarkup | None` — adds `📤 Поделиться в чат` (`SwitchInlineQueryChosenChat(query=f"game_{game_id}", allow_user_chats=True, allow_group_chats=True)`), `🌐 Открытый сбор` / `🔒 Приватная` (`admin:{game_id}:toggle_public`), and (when `can_manage_orgs=True`) `👥 Организаторы` (`admin:{game_id}:orgs`).
  - `broadcast_groups_keyboard(game_id: str, chats: list[dict], linked_chat_ids: set[int]) -> InlineKeyboardMarkup` — adds `📤 Поделиться в чат` row at the top.
  - `organizers_menu_keyboard(game_id: str, co_organizers: list[dict], candidates: list[dict]) -> InlineKeyboardMarkup` — uses `or:{game_id}:{tg_id}` (remove), `oa:{game_id}:{tg_id}` (add), `admin:{game_id}:transfer_menu`, `admin:{game_id}:settings`.
  - `transfer_ownership_keyboard(game_id: str, candidates: list[dict]) -> InlineKeyboardMarkup` — uses `ot:{game_id}:{tg_id}`, `admin:{game_id}:orgs`.
  - `transfer_confirm_keyboard(game_id: str, target_telegram_id: int) -> InlineKeyboardMarkup` — uses `oc:{game_id}:{target_telegram_id}`, `admin:{game_id}:orgs`.
  - `my_games_keyboard(games: list[dict], timezone_name: str) -> InlineKeyboardMarkup` — buttons pointing to `admin:{game_id}:settings`.

- [ ] **Step 1: Write failing keyboard tests (including 64-byte callback_data check)**

Add tests to `tests/test_keyboards.py`:
- `test_game_keyboard_includes_manage_button_for_active_and_finished_not_closed`: verifies `⚙️ Управление` (`admin:<id>:settings`) is present for `registration_open`, `registration_closed`, `game_started`, `finished`, `payment_collection`, and absent (`None`) for `cancelled` and `closed`.
- `test_admin_game_keyboard_includes_share_visibility_and_owner_only_orgs`: verifies `switch_inline_query_chosen_chat` with `query=f"game_{gid}"`, `toggle_public` label toggling between `🔒 Приватная` and `🌐 Открытый сбор`, and `👥 Организаторы` shown only when `can_manage_orgs=True`.
- `test_organizers_and_transfer_keyboards_callback_data_under_64_bytes`: verifies all `callback_data` in `organizers_menu_keyboard`, `transfer_ownership_keyboard`, and `transfer_confirm_keyboard` are `<= 64` UTF-8 bytes even with 24-char `ObjectId` and 15-digit `telegram_id`.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_keyboards.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement keyboard updates in `app/bot/keyboards.py`**

Implement the exact signatures and button layouts listed in **Interfaces**. Ensure `broadcast_groups_keyboard` renders cleanly when `chats == []` (still showing `📤 Поделиться в чат` and `⚙️ Меню игры`, omitting `📢 Опубликовать во всех`).

- [ ] **Step 4: Run tests to verify pass**

Run: `./.venv/bin/pytest tests/test_keyboards.py tests/test_admin_keyboards_post_finish.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/bot/keyboards.py tests/test_keyboards.py
git commit -m "feat: add inline sharing, visibility, and organizer keyboards"
```

---

### Task 6: Telegram Bot Inline Mode & Unified `update_game_message`

**Files:**
- Modify: `app/bot/handlers.py:125-225` (plus new inline handlers)
- Test: `tests/test_bot_multi_organizer.py`

**Interfaces:**
- Consumes: `GameRepository.add_inline_message`, `remove_inline_message`, `list_active_by_manager`, `can_manage_game`, `game_keyboard`, `format_game_message`
- Produces in `app/bot/handlers.py`:
  - `_update_single_inline_message(bot, game_repo, game_id, inline_message_id, *, text, reply_markup, link_preview_options) -> None`
  - `update_game_message(bot, game: dict) -> None` — updates both `messages` and `inline_messages` in parallel.
  - `_capture_inline_message_if_present(game_id: str, callback: CallbackQuery) -> None`
  - `@router.inline_query()` `handle_inline_query(inline_query: InlineQuery) -> None`
  - `@router.chosen_inline_result()` `handle_chosen_inline_result(chosen: ChosenInlineResult) -> None`

- [ ] **Step 1: Write failing tests for Inline Mode and unified `update_game_message` (pins Review Focus #2)**

Create `tests/test_bot_multi_organizer.py` with tests:
- `test_update_game_message_updates_group_and_inline_and_prunes_dead_inline`: game has 1 group message + 2 inline messages (`"inl_ok"`, `"inl_dead"`). `bot.edit_message_text` raises `TelegramBadRequest(..., "Bad Request: MESSAGE_ID_INVALID")` for `"inl_dead"` and succeeds for `"inl_ok"` and the group message. Assert `"inl_ok"` was edited, group message was edited, and `game_repo.remove_inline_message(game_id, "inl_dead")` was called.
- `test_inline_query_by_game_id_authorizes_and_returns_article`:
  - owner querying `f"game_{game_id}"` gets 1 `InlineQueryResultArticle` with `reply_markup` present (`cache_time=0, is_personal=True`);
  - outsider querying private game gets empty results `[]`;
  - outsider querying public game (`is_public=True`) gets 1 result.
- `test_inline_query_empty_returns_managers_active_games`: user with 2 managed active games gets 2 `InlineQueryResultArticle` items.
- `test_chosen_inline_result_records_inline_message_id`: `result_id=f"game_{game_id}"`, `inline_message_id="inl_123"` calls `game_repo.add_inline_message(game_id, "inl_123", shared_by=user_id)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_bot_multi_organizer.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement Inline Mode handlers and extend `update_game_message` in `app/bot/handlers.py`**

1. Add `_update_single_inline_message` calling `bot.edit_message_text(inline_message_id=..., text=..., reply_markup=..., parse_mode="HTML", link_preview_options=...)`. Ignore `"message is not modified"`; on `"message_id_invalid"` / `"inline message not found"` / `"message to edit not found"` (case-insensitive) call `await game_repo.remove_inline_message(game_id, inline_message_id)`.
2. In `update_game_message`, collect both `messages` and `inline_messages = list(game.get("inline_messages") or [])`, return early only when BOTH are empty, and gather both task lists together.
3. Add `_capture_inline_message_if_present(game_id, callback)` that checks `if getattr(callback, "inline_message_id", None):` and calls `GameRepository(get_db()).add_inline_message(...)`.
4. Implement `handle_inline_query` (handling `game_<id>` and empty/title search) and `handle_chosen_inline_result`.

- [ ] **Step 4: Run tests to verify pass**

Run: `./.venv/bin/pytest tests/test_bot_multi_organizer.py tests/test_update_game_message.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/bot/handlers.py tests/test_bot_multi_organizer.py
git commit -m "feat: add Telegram inline mode publishing and inline_message_id sync"
```

---

### Task 7: Telegram Bot Multi-Organizer Permissions, `/my_games`, Co-Organizers & Group Isolation

**Files:**
- Modify: `app/bot/handlers.py:90-100,225-245,320-1495,1740-2449`
- Test: `tests/test_bot_multi_organizer.py` (append tests)

**Interfaces:**
- Consumes: Task 1 `permissions.*`, Task 2 repo methods, Task 3 `chat_access.*`, Task 5 keyboards, Task 6 `_capture_inline_message_if_present`.
- Produces in `app/bot/handlers.py`:
  - Open `/new_game` (with active-game limit, personal default location, `member_ids` tracking, no group admin rights required).
  - New `/my_games` command handler.
  - Updated `/start` and `on_my_chat_member` (`added_by` + `member_ids`).
  - Per-game authorization across all management commands, `admin:*`, `vr:*`, `pay:*`, and FSM inputs (`AdminEditState`, `AdminFinishGameState`, `AdminPaymentDurationState`, `AdminCardState`).
  - New callback handlers: `admin:<id>:toggle_public`, `admin:<id>:orgs`, `admin:<id>:transfer_menu`, `oa:<id>:<tg_id>`, `or:<id>:<tg_id>`, `ot:<id>:<tg_id>`, `oc:<id>:<tg_id>`.
  - `PENDING_PRIVATE_ACTIONS` support for `open_admin_menu` (when organizer taps `⚙️ Управление` on an inline/group card before running `/start`).
  - Multi-manager notifications in `check_and_notify_all_paid`.

- [ ] **Step 1: Write failing bot tests (pins Review Focus #1 & #5)**

Append tests to `tests/test_bot_multi_organizer.py`:
- `test_new_game_allowed_for_regular_user_and_enforces_limit`: regular user creates game in group (even when `message.delete` raises `TelegramBadRequest("message can't be deleted")` — succeeds and calls `chat_repo.add_member`); when `count_active_by_owner == 5`, replies with limit error and does not call `create_game`.
- `test_game_settings_in_group_opens_callers_own_game` *(Review Focus #5)*: Organizer A and Organizer B invoke `/game_settings` in the same group; `get_manageable_for_chat_by_user(chat_id, user_id, is_super_admin=False)` is called with each caller's `user_id` so each gets their own game.
- `test_inline_card_manage_button_with_no_message_and_no_dm_queues_pending` *(Review Focus #1)*: `callback.message = None`, `callback.inline_message_id = "inl_99"`, `send_private_message` returns `None` → captures `"inl_99"`, sets `PENDING_PRIVATE_ACTIONS[uid] = {"type": "open_admin_menu", "game_id": game_id}`, and calls `callback.answer(..., show_alert=True)`.
- `test_non_organizer_clicking_manage_gets_alert`: outsider clicking `admin:<id>:settings` gets alert `"Управление доступно только организатору"`.
- `test_co_organizer_add_remove_and_transfer_ownership_callbacks`: owner adds participant via `oa:<id>:<tg_id>`, removes via `or:<id>:<tg_id>`, transfers ownership via `oc:<id>:<tg_id>` (notifying new owner in DM); co-organizer attempting `oa:` gets rejected with alert.
- `test_personal_card_used_on_payment_start_without_overwriting_global`: regular owner starting payments reads/writes `UserRepository` default payment details and does NOT call `SettingsRepository.set_default_payment_details`.
- `test_check_and_notify_all_paid_notifies_owner_and_co_organizers`: sends DM to every ID returned by `get_game_manager_ids(game)`.
- `test_my_games_command_lists_managed_games`: `/my_games` in DM renders `my_games_keyboard` with active games managed by the user.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_bot_multi_organizer.py -v`
Expected: FAIL.

- [ ] **Step 3: Refactor `app/bot/handlers.py` to per-game authorization and add new handlers**

Make these targeted updates in `app/bot/handlers.py`:
1. Keep `is_admin(user_id)` as an alias to `is_super_admin(user_id)` (for any external imports/tests), and use `can_manage_game(user_id, game)` / `can_manage_organizers(user_id, game)` everywhere a game is managed.
2. Update `get_active_game_or_reply(message)` to fetch via `get_manageable_for_chat_by_user(chat_id, uid, is_super_admin=is_super_admin(uid))` in groups and `get_latest_manageable_by_user(uid, is_super_admin=is_super_admin(uid))` in DM.
3. Update `on_my_chat_member` to pass `added_by=event.from_user.id if event.from_user else None` to `upsert_chat`. In `game_callback` / `payment_callback`, if `callback.message` is in a group, call `await ChatRepository(db).add_member(callback.message.chat.id, callback.from_user.id)` (best-effort) and always call `await _capture_inline_message_if_present(game_id, callback)`.
4. Open `/new_game` to all users; enforce `max_active_games_per_user`; pass `is_admin=is_super_admin(uid)` to `upsert_from_telegram`; use personal `default_location` with global fallback; in DM send card + `render_broadcast_menu`.
5. Update `/start` text, add `open_admin_menu` branch to `process_pending_private_action`, and add `/my_games` handler.
6. Update `admin_callback` and `vr:` and all FSM handlers (`AdminEditState`, `AdminFinishGameState`, `AdminPaymentDurationState`, `AdminCardState`) to load the `game` from `game_id` and check `can_manage_game(uid, game)` (safely handling `callback.message is None` for inline cards!).
7. Update `render_broadcast_menu` and `pub`/`pub_all`/`repub`/`repub_all`/`unpub` actions to use `list_accessible_chats` and `verify_user_can_publish_to_chat`.
8. Update location save (`_apply_location_update`) and payment card read/save (`execute_start_payments`, `pay_dur_menu`, `admin_payment_duration_input`) to use `UserRepository` personal defaults (global card fallback & write ONLY for `is_super_admin`; location fallback to global without overwriting global for regular users).
9. Add `toggle_public`, `orgs`, `transfer_menu` actions in `admin_callback` and short callback handler `@router.callback_query(F.data.startswith(("oa:", "or:", "ot:", "oc:")))`.
10. Update `check_and_notify_all_paid` to iterate `get_game_manager_ids(game)`.

- [ ] **Step 4: Run bot tests**

Run: `./.venv/bin/pytest tests/test_bot_multi_organizer.py tests/test_new_game_short.py tests/test_finish_game_and_admin_ux.py tests/test_bot_card_flow.py tests/test_bot_finish_to_payment.py -v`
Expected: PASS (note any legacy tests asserting "non-admin cannot run `/new_game`" for Task 9 cleanup, or update them cleanly if they directly contradict the new spec).

- [ ] **Step 5: Commit**

```bash
git add app/bot/handlers.py tests/test_bot_multi_organizer.py
git commit -m "feat: enable multi-organizer bot workflows, /my_games, co-organizers, and group isolation"
```

---

### Task 8: Frontend Deep-Linking, Create Game Modal & Multi-Organizer Controls

**Files:**
- Modify: `frontend/src/hooks/useTelegram.ts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/pages/PublicSchedule.tsx`
- Modify: `frontend/src/pages/CabinetPage.tsx`
- Modify: `frontend/src/components/AdminControls.tsx`
- Create: `frontend/src/components/CreateGameModal.tsx`
- Create: `frontend/src/components/OrganizersModal.tsx`

**Interfaces:**
- Consumes Task 4 REST endpoints (`GET /api/games?scope=public|my`, `GET /api/games/{id}`, `POST /api/admin/games`, `PATCH /api/admin/games/{id}`, `POST/DELETE /api/admin/games/{id}/co-organizers`, `POST /api/admin/games/{id}/transfer-ownership`, `GET /api/admin/chats`).
- Produces:
  - `useTelegram()` returning `startParam: string | null` and `switchInlineQuery(query: string, chatTypes?: string[]): boolean`.
  - `CreateGameModal({ isOpen, onClose, onCreated })`
  - `OrganizersModal({ isOpen, onClose, gameId, createdBy, coOrganizers, participants, onRefresh })`

- [ ] **Step 1: Update `useTelegram.ts` and `App.tsx` for deep-linking**

1. In `frontend/src/hooks/useTelegram.ts`: expose `startParam: tg?.initDataUnsafe?.start_param || null` and `switchInlineQuery(query: string, chatTypes: string[] = ["groups", "users"]): boolean` (calls `tg.switchInlineQuery(query, chatTypes)` if available, returns `true`/`false`).
2. In `frontend/src/App.tsx`: on mount, extract `gameId` from `new URLSearchParams(window.location.search).get("game_id")` OR `startParam` matching `/^game_([a-f0-9]{24})$/i`. If found, set `selectedGameId(gameId)` and `currentTab("cabinet")`.

- [ ] **Step 2: Create `CreateGameModal.tsx` and `OrganizersModal.tsx`**

1. `frontend/src/components/CreateGameModal.tsx`: form with `title` (default `"⚽ Футбол 5х5"`), `date` + `time` inputs (combined to ISO string), `max_players` (15), `hourly_rate` (600), `duration_minutes` (90), `friends_open_after_hours` (6), and `is_public` toggle (default `false`). Submits `POST /api/admin/games`, shows API error text on failure, calls `onCreated(res.id)` on success.
2. `frontend/src/components/OrganizersModal.tsx`: lists current `coOrganizers` (matched to participant names or `#telegram_id`) with remove button (`DELETE /api/admin/games/${gameId}/co-organizers/${tgId}`), lists candidate participants with numeric `telegram_id` not yet owner/co-organizer with add button (`POST /api/admin/games/${gameId}/co-organizers`), and provides a "Передать владение" flow with confirmation calling `POST /api/admin/games/${gameId}/transfer-ownership`.

- [ ] **Step 3: Update `PublicSchedule.tsx`, `CabinetPage.tsx`, and `AdminControls.tsx`**

1. `PublicSchedule.tsx`: change `apiRequest("/api/games")` to `apiRequest("/api/games?scope=public")`.
2. `CabinetPage.tsx`:
   - Fetch `/api/games?scope=my` (when `user` is logged in). If `initialGameId` is set, load it directly even if not in `games`.
   - Render compact horizontal game switcher chips when `games.length > 1` + **«➕ Создать игру»** button for every authenticated user opening `CreateGameModal` (on created: reload `my` games and select the new `id`).
   - Compute `const canManage = Boolean(game?.can_manage);` and `const isOwner = Boolean(game?.is_owner);` — pass `canManage` to `AdminControls` and `RosterList` instead of global `isAdmin`.
   - Pass `isPublic={Boolean(game.is_public)}`, `isOwner={isOwner}`, `createdBy={game.created_by}`, `coOrganizers={game.co_organizers || []}`, `participants={game.participants || []}` to `AdminControls`.
3. `AdminControls.tsx`:
   - Add **«📤 Поделиться в чат»** button: calls `switchInlineQuery("game_" + gameId, ["groups", "users"])`; if `false` (desktop browser), copies `${window.location.origin}/app?game_id=${gameId}` to clipboard and shows brief `"Ссылка скопирована"` feedback.
   - Add **«🌐 Открытый сбор / 🔒 Приватная»** toggle button calling `PATCH /api/admin/games/${gameId}` with `{ is_public: !isPublic }`.
   - Add **«👥 Организаторы»** button (rendered only when `isOwner`) opening `OrganizersModal`.
   - In the Publish modal, when `chats.length === 0`, display a clear hint explaining Inline sharing («📤 Поделиться в чат» works without adding the bot) vs adding the bot as a regular member for notifications and photo reports.

- [ ] **Step 4: Build frontend to verify TypeScript and Vite bundle**

Run: `npm --prefix frontend run build`
Expected: PASS (exit code 0, zero TypeScript/build errors).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/hooks/useTelegram.ts frontend/src/App.tsx frontend/src/pages/PublicSchedule.tsx frontend/src/pages/CabinetPage.tsx frontend/src/components/AdminControls.tsx frontend/src/components/CreateGameModal.tsx frontend/src/components/OrganizersModal.tsx
git commit -m "feat: add Mini App game creation, deep-linking, inline share, and organizer controls"
```

---

### Task 9: Legacy Test Alignment, Full Regression Verification & Docs

**Files:**
- Modify: `README.md` (document multi-organizer usage and `@BotFather` `/setinline` + `/setinlinefeedback` setup)
- Modify: any existing tests in `tests/` whose assertions explicitly encoded the obsolete "only global admin can create a game" or "anonymous `GET /api/games` returns private games" behavior.

**Interfaces:**
- Consumes: all previous tasks.
- Produces: green full test suite, clean frontend build, updated `README.md`.

- [ ] **Step 1: Run full pytest suite to identify any legacy test expectations that changed**

Run: `./.venv/bin/pytest -v`
Expected: inspect any failures caused strictly by intentional spec changes (e.g., `test_api_games.py` mocking `list_active_games` instead of `list_active_public`, or `test_new_game_short.py` asserting non-admin rejection).

- [ ] **Step 2: Update affected legacy tests to reflect the new spec**

Update only assertions that tested the superseded global-admin-only or always-public behavior; do not weaken any unrelated test.

- [ ] **Step 3: Document `@BotFather` Inline setup and multi-organizer rules in `README.md`**

Add a concise section covering:
- Anyone can create a game (`/new_game` or Mini App) and manage their own game (up to 5 active games).
- Hybrid publishing: Inline Mode (`@BotFather` → `/setinline` and `/setinlinefeedback` set to `100%`) vs adding the bot to a group as a regular member (no admin rights required).
- Privacy (`is_public` / «Открытый сбор»), co-organizers, and ownership transfer.

- [ ] **Step 4: Run final full verification**

Run:
1. `./.venv/bin/pytest -v` → Expected: ALL PASS.
2. `./.venv/bin/python -c "import app.main; print('OK')"` → Expected: `OK`.
3. `npm --prefix frontend run build` → Expected: exit code 0.

- [ ] **Step 5: Commit**

```bash
git add README.md tests/
git commit -m "docs: document multi-organizer and inline mode setup; align legacy tests"
```
