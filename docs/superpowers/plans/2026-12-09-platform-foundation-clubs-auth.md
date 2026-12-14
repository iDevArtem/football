# Platform Foundation (Hybrid Auth, Profiles, Clubs & Web Cabinet) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the `football_bot` backend and React frontend onto a canonical `user_id: ObjectId` model with hybrid authentication (Email+password, Google OAuth, Telegram TMA/Widget + account linking), multi-role clubs, strict `Игрок N` player privacy, Telegram DM game card delivery, root-level API routing (no `/api/` prefix for API subdomain), and a full multi-page web site & personal cabinet.

**Architecture:** Single FastAPI + aiogram 3 + MongoDB backend (Approach B, fresh database) mounted on an API subdomain (`api.<domain>`) with root paths (`/health`, `/auth/*`, `/users/*`, `/clubs/*`, `/games/*`, `/admin/*`), paired with a React 18 + `react-router-dom` SPA calling `VITE_API_BASE_URL`. Every internal reference uses `user_id: ObjectId`; a single `privacy.py` gate masks all non-club-mate player data to `"Игрок N"`; DM game cards and club notifications are dispatched asynchronously via a rate-limited background worker.

**Tech Stack:** Python 3.12, FastAPI 0.115, aiogram 3.13, PyMongo 4.10 (`AsyncMongoClient`), `pwdlib[argon2]`, `aiosmtplib`, `google-auth`, PyJWT, React 18, TypeScript, Vite, Tailwind CSS, `react-router-dom`, `pytest`.

**Spec:** [docs/superpowers/specs/2026-12-09-platform-foundation-clubs-auth-design.md](file:///Users/idev/dev/football_bot/docs/superpowers/specs/2026-12-09-platform-foundation-clubs-auth-design.md)

## Global Constraints

- Canonical identity everywhere in MongoDB (`users`, `clubs`, `club_memberships`, `club_invites`, `auth_tokens`, `chats`, `games`, `participants`, `payments`) and JWT (`sub`) is `user_id: ObjectId` (`str(ObjectId)` in JSON/JWT); `telegram_id` is an optional unique field on `users` only (plus transport cache in `games.dm_messages`).
- No `/api/` prefix anywhere in backend routes or frontend requests: root paths are `/health`, `/auth/*`, `/users/*`, `/clubs/*`, `/games/*`, `/admin/*`.
- Player profile positions use exact enum values `"GK"`, `"DEF"`, `"MID"`, `"FWD"`; `secondary_positions` has max 3 unique items and must not repeat `primary_position`.
- Club roles use exact enum values `"owner"`, `"manager"`, `"coach"`, `"player"`; active membership always has non-empty `roles`; an active club must always retain at least one active `"owner"`.
- Telegram chat linking enforces `1 chat → max 1 club` (`409 Conflict` on collision) and `1 club → N chats`.
- Privacy gate: real user name, avatar, positions, bio, and `user_id` are returned ONLY when the viewer is authenticated AND is self, super-admin, or shares at least one active club with the target; otherwise players and their friends are masked as `"Игрок N"` (`is_masked: true`, `user_id: null`, `added_by_user_id: null`).
- Never return `password_hash`, `email`, `telegram_id`, `telegram_username`, or `google_id` of another user in any endpoint.
- Telegram `callback_data` must stay ≤ 64 bytes.
- Never bypass user-denied git operations; run tests with `./.venv/bin/pytest` and frontend builds with `npm --prefix frontend run build`.

## Review Focus

- **Position validation edge cases:** sending `primary_position: "GK"` with `secondary_positions: ["GK", "DEF"]` or >3 secondary positions must return `422` without mutating DB → tested in Task 5.
- **Email normalization & duplicate race:** registering `"User@Example.COM "` then logging in or re-registering as `"user@example.com"` must normalize to lowercase/trimmed and return `409 Conflict` on duplicate → tested in Tasks 2 & 3.
- **Invite limit, expiry & idempotency:** accepting an expired or maxed-out (`max_uses: 1`) invite returns `410 Gone`, and an already-active club member accepting an invite succeeds idempotently without incrementing `uses_count` → tested in Tasks 4 & 6.
- **Friend of a masked player leaking identity:** in a public game roster viewed by a guest or outsider, both the player and any friend added by that player must serialize as `"Игрок N"` (`is_masked: true`, `added_by_user_id: null`), leaking neither friend's name nor inviter's identity → tested in Tasks 5 & 8.
- **Blocked bot during club DM broadcast:** when one member triggers `TelegramForbiddenError` during DM card broadcast or live update, that user is marked `bot_started = False`, their `dm_messages` entry is pruned, and all remaining club members still receive delivery → tested in Task 9.

---

## File Structure Map

**Backend — Create:**
- `app/services/passwords.py` — Argon2 password hashing, verification, strength check.
- `app/services/email.py` — Async SMTP sender (`aiosmtplib`) + dev console fallback for verification & reset emails.
- `app/repositories/auth_tokens.py` — SHA-256 hashed single-use tokens (`email_verify`, `password_reset`, `telegram_link`).
- `app/repositories/clubs.py` — `clubs` collection CRUD + slug generation.
- `app/repositories/club_memberships.py` — `club_memberships` CRUD, shared-club queries, last-owner invariant.
- `app/repositories/club_invites.py` — `club_invites` CRUD + atomic consumption.
- `app/services/club_permissions.py` — Role permission matrix for `owner / manager / coach / player`.
- `app/services/privacy.py` — Centralized `Игрок N` masking and profile visibility enforcement.
- `app/services/dm_notifications.py` — Rate-limited DM game card broadcast, live update, and personal club/game notifications.
- `app/api/routers/users.py` — `/users/me/profile` and `/users/{user_id}`.
- `app/api/routers/clubs.py` — `/clubs/*` (catalog, CRUD, requests, members/roles, invites, Telegram chat linking).

**Backend — Modify:**
- `requirements.txt` — add `pwdlib[argon2]`, `aiosmtplib`, `google-auth`, `requests`, `email-validator`.
- `app/config/settings.py` — add `cors_origins`, `google_client_id`, `smtp_*`.
- `app/db/mongo.py` — canonical indexes for all 9 collections.
- `app/main.py` — root-mounted routers (no `/api/`), `/health`, CORS from `cors_origins` + `webapp_url`, remove legacy SPA fallback.
- `app/api/auth.py` — `user_id`-based JWT (`sub`, `is_super_admin`) + `verify_google_id_token`.
- `app/api/dependencies.py` — live DB user resolution by `ObjectId(sub)`, `require_verified_user`, `require_admin`, `require_game_manager`, `require_game_owner`.
- `app/api/routers/auth.py` — full hybrid auth + Web ↔ Telegram/Google/Email linking endpoints.
- `app/repositories/users.py`, `chats.py`, `games.py`, `participants.py`, `payments.py` — canonical `user_id: ObjectId`, `club_id`, `dm_messages`.
- `app/services/permissions.py`, `game_access.py`, `chat_access.py`, `render.py`, `activity_notifications.py`, `scheduler.py` — canonical `user_id` + club integration.
- `app/api/routers/games.py`, `app/api/routers/admin.py`, `app/api/sync.py` — canonical `user_id`, `club_id`, `privacy.py` masking, DM triggers.
- `app/bot/handlers.py`, `app/bot/keyboards.py` — resolve `tg_user → user_id`, `/start link_<token>`, `bot_started`, club inheritance.

**Frontend — Modify & Create:**
- `frontend/nginx.conf` — remove `/api/` location block.
- `frontend/package.json` — add `react-router-dom`.
- `frontend/src/api/client.ts` — strip `/api/` prefixes, keep `VITE_API_BASE_URL`.
- `frontend/src/hooks/useAuth.tsx` — hybrid auth state & methods.
- `frontend/src/App.tsx` — `BrowserRouter` routes + TMA auto-redirect + `CabinetLayout`.
- `frontend/src/components/CabinetLayout.tsx`, `PositionBadges.tsx`, `CreateClubModal.tsx`, `Navbar.tsx` (updated), `RosterList.tsx` (updated), `CreateGameModal.tsx` (updated).
- `frontend/src/pages/`: `PublicSchedule.tsx` (updated), `PublicClubsPage.tsx`, `PublicClubDetailPage.tsx`, `LoginPage.tsx`, `RegisterPage.tsx`, `VerifyEmailPage.tsx`, `ResetPasswordPage.tsx`, `InviteAcceptPage.tsx`, `CabinetDashboardPage.tsx`, `MyClubsPage.tsx`, `ClubWorkspacePage.tsx`, `CabinetPage.tsx` (updated), `PlayerProfilePage.tsx`, `MyProfilePage.tsx`.

---

### Task 1: Dependencies, Settings, Canonical MongoDB Indexes & Root API Routing

**Files:**
- Modify: `requirements.txt`
- Modify: `app/config/settings.py`
- Modify: `.env.example`
- Modify: `app/db/mongo.py`
- Modify: `app/main.py`
- Modify: `frontend/nginx.conf`
- Test: `tests/test_foundation_infra.py`

**Interfaces:**
- Produces:
  - `Settings`: adds `cors_origins: str = ""`, `google_client_id: str = ""`, `smtp_host: str = ""`, `smtp_port: int = 587`, `smtp_user: str = ""`, `smtp_password: str = ""`, `smtp_from: str = ""`, `smtp_use_tls: bool = True`, plus property `parsed_cors_origins -> list[str]`.
  - `create_indexes(db)` in `app/db/mongo.py` creating all canonical partial unique and TTL indexes from Spec §3.
  - `app` in `app/main.py` exposing `GET /health` and mounting routers without `/api/` prefix.

- [ ] **Step 1: Write failing tests in `tests/test_foundation_infra.py`**

```python
import pytest
from unittest.mock import AsyncMock, MagicMock
from fastapi.testclient import TestClient

from app.config.settings import Settings
from app.db.mongo import create_indexes
from app.main import app


def test_settings_parses_cors_origins_and_smtp_defaults():
    s = Settings(
        cors_origins="https://football.idev.wtf, https://staging.idev.wtf/",
        google_client_id="gid-123",
        smtp_host="smtp.example.com",
    )
    assert s.parsed_cors_origins == ["https://football.idev.wtf", "https://staging.idev.wtf"]
    assert s.google_client_id == "gid-123"
    assert s.smtp_port == 587
    assert s.smtp_use_tls is True


@pytest.mark.asyncio
async def test_create_indexes_creates_canonical_partial_and_ttl_indexes():
    calls = []
    class FakeCol:
        def __init__(self, name): self.name = name
        async def create_index(self, keys, **kwargs):
            calls.append((self.name, keys, kwargs))
    db = MagicMock()
    for name in ("users", "clubs", "club_memberships", "club_invites", "auth_tokens", "chats", "games", "participants", "payments"):
        setattr(db, name, FakeCol(name))

    await create_indexes(db)

    assert ("users", "email", {"unique": True, "partialFilterExpression": {"email": {"$type": "string"}}}) in calls
    assert ("users", "google_id", {"unique": True, "partialFilterExpression": {"google_id": {"$type": "string"}}}) in calls
    assert ("users", "telegram_id", {"unique": True, "partialFilterExpression": {"telegram_id": {"$type": "number"}}}) in calls
    assert ("clubs", "slug", {"unique": True}) in calls
    assert ("club_memberships", [("club_id", 1), ("user_id", 1)], {"unique": True}) in calls
    assert ("club_invites", "token", {"unique": True}) in calls
    assert ("auth_tokens", "token_hash", {"unique": True}) in calls
    assert ("auth_tokens", "expires_at", {"expireAfterSeconds": 0}) in calls
    assert ("participants", [("game_id", 1), ("user_id", 1)], {"unique": True, "partialFilterExpression": {"type": "player", "user_id": {"$type": "objectId"}}}) in calls


def test_health_at_root_and_no_api_prefix():
    routes = {route.path for route in app.routes}
    assert "/health" in routes
    assert "/api/health" not in routes
    assert not any(p.startswith("/api/") for p in routes)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_foundation_infra.py -v`
Expected: FAIL (missing `parsed_cors_origins`, old indexes, `/api/health` present).

- [ ] **Step 3: Install new Python dependencies and update `requirements.txt`**

Add `pwdlib[argon2]==0.2.1`, `aiosmtplib==3.0.2`, `google-auth==2.36.0`, `requests==2.32.3`, `email-validator==2.2.0` to `requirements.txt` and install them into `.venv` via `./.venv/bin/pip install -r requirements.txt`.

- [ ] **Step 4: Implement settings, indexes, root routing, and nginx cleanup**

- In `app/config/settings.py`: add the env fields listed in Interfaces and `parsed_cors_origins` (stripping trailing slashes and empty entries via `_extract_origin` logic). Document `CORS_ORIGINS`, `GOOGLE_CLIENT_ID`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`, `VITE_API_BASE_URL`, and `VITE_GOOGLE_CLIENT_ID` in `.env.example`.
- In `app/db/mongo.py`: update `create_indexes(db)` to create every index specified in Spec §3 (users partial unique indexes, clubs, club_memberships, club_invites, auth_tokens TTL + unique, chats `club_id` + `member_user_ids`, games `club_id`/`created_by`/`co_organizers`, participants `user_id`/`added_by_user_id`, payments).
- In `app/main.py`: rename `@app.get("/api/health")` → `@app.get("/health")`, change router prefixes from `/api/auth`, `/api/games`, `/api/admin` to `/auth`, `/games`, `/admin`, include origins from `settings.parsed_cors_origins`, remove the legacy SPA fallback block (`STATIC_DIR` & `/{full_path:path}`).
- In `frontend/nginx.conf`: remove the `location ^~ /api/` block.

- [ ] **Step 5: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_foundation_infra.py -v`
Expected: PASS (3 passed).

- [ ] **Step 6: Commit**

```bash
git add requirements.txt app/config/settings.py .env.example app/db/mongo.py app/main.py frontend/nginx.conf tests/test_foundation_infra.py
git commit -m "feat: add canonical db indexes, root API routing, and auth/smtp config"
```

---

### Task 2: Password Service, Email Service, `AuthTokenRepository` & Canonical `UserRepository`

**Files:**
- Create: `app/services/passwords.py`
- Create: `app/services/email.py`
- Create: `app/repositories/auth_tokens.py`
- Modify: `app/repositories/users.py`
- Test: `tests/test_users_and_auth_services.py`

**Interfaces:**
- Consumes: `Settings` from Task 1.
- Produces:
  - `app/services/passwords.py`: `hash_password(password: str) -> str`, `verify_password(password: str, password_hash: str) -> bool`, `validate_password_strength(password: str) -> None` (raises `ValueError` if `len < 8`).
  - `app/services/email.py`: `async send_email(to_email: str, subject: str, body_text: str) -> None`, `async send_verification_email(to_email: str, raw_token: str) -> None`, `async send_password_reset_email(to_email: str, raw_token: str) -> None`.
  - `app/repositories/auth_tokens.py`: `AuthTokenRepository(db)` with `async create_token(user_id: ObjectId, token_type: str, ttl_seconds: int, target_email: str | None = None) -> str` (returns raw token, stores SHA-256 `token_hash`), `async consume_token(raw_token: str, token_type: str) -> dict | None` (atomically sets `used_at` only if `used_at is None` and `expires_at > now`).
  - `app/repositories/users.py`: `UserRepository(db)` with `normalize_email(email: str) -> str`, `async get_by_id(user_id: ObjectId | str) -> dict | None`, `async list_by_ids(user_ids: list[ObjectId]) -> list[dict]`, `async get_by_email(email: str) -> dict | None`, `async get_by_google_id(google_id: str) -> dict | None`, `async get_by_telegram_id(telegram_id: int) -> dict | None`, `async create_email_user(email: str, password_hash: str, display_name: str) -> dict`, `async create_google_user(google_id: str, email: str, display_name: str, avatar_url: str | None = None) -> dict`, `async upsert_from_telegram(tg_user, is_super_admin: bool = False, mark_bot_started: bool = False) -> dict`, `async mark_email_verified(user_id: ObjectId, email: str | None = None) -> dict | None`, `async update_password(user_id: ObjectId, password_hash: str) -> None`, `async link_telegram(user_id: ObjectId, telegram_id: int, telegram_username: str | None, mark_bot_started: bool = False) -> dict`, `async link_google(user_id: ObjectId, google_id: str, email: str | None = None) -> dict`, `async link_email(user_id: ObjectId, email: str, password_hash: str) -> dict`, `async unlink_provider(user_id: ObjectId, provider: str) -> dict`, `async set_bot_started(user_id: ObjectId, started: bool) -> None`, `async update_profile(user_id: ObjectId, updates: dict) -> dict | None`, `async get_default_payment_details(user_id: ObjectId) -> dict`, `async set_default_payment_details(user_id: ObjectId, card_number: str, recipient: str) -> None`, `async get_default_location(user_id: ObjectId) -> dict | None`, `async set_default_location(user_id: ObjectId, *, title: str, address: str, latitude: float, longitude: float) -> None`.

- [ ] **Step 1: Write failing tests in `tests/test_users_and_auth_services.py`**

Cover:
- `test_password_hash_verify_and_min_length`: `validate_password_strength("short")` raises `ValueError`; `verify_password("StrongPass1", hash_password("StrongPass1"))` is `True`.
- `test_email_service_logs_link_in_dev_mode_when_smtp_unset`: with `smtp_host=""` and `allow_insecure_defaults=True`, `send_verification_email` succeeds and logs the `/verify-email?token=...` URL.
- `test_auth_token_create_and_single_use_consume`: raw token != stored `token_hash` (SHA-256), first `consume_token` returns doc, second `consume_token` returns `None`, expired token returns `None`.
- `test_user_repo_email_normalization_and_duplicate_conflict` *(Review Focus #2)*: `create_email_user("User@Example.COM ", ...)` stores `"user@example.com"`; `get_by_email("user@example.com")` finds it; duplicate raises `ValueError("EMAIL_ALREADY_EXISTS")` (or `DuplicateKeyError` mapped to domain error).
- `test_user_repo_unlink_last_provider_rejected`: user with only `telegram_id` calling `unlink_provider(uid, "telegram")` raises `ValueError("CANNOT_UNLINK_LAST_PROVIDER")`; user with both `password_hash` and `telegram_id` succeeds.
- `test_user_repo_upsert_from_telegram_preserves_existing_email_and_profile`: updating from Telegram sets `telegram_username` and `bot_started` without wiping `email`, `player_profile`, or custom `display_name`.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_users_and_auth_services.py -v`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Implement `passwords.py`, `email.py`, `auth_tokens.py`, and rewrite `users.py`**

- `app/services/passwords.py`: use `pwdlib.PasswordHash.recommended()` (Argon2).
- `app/services/email.py`: build URLs using `settings.webapp_url.rstrip("/")`; send via `aiosmtplib.send` when `settings.smtp_host` is configured; log URL via `logger.warning` when `settings.allow_insecure_defaults` is `True`; raise `RuntimeError("SMTP is not configured")` otherwise.
- `app/repositories/auth_tokens.py`: generate `secrets.token_urlsafe(32)`, hash with `hashlib.sha256`, consume via `find_one_and_update({"token_hash": ..., "type": ..., "used_at": None, "expires_at": {"$gt": now}}, {"$set": {"used_at": now}})`.
- `app/repositories/users.py`: implement all methods in Interfaces; define domain exceptions `ConflictError(ValueError)` and `LastAuthMethodError(ValueError)` for clean HTTP `409`/`400` mapping; default `player_profile` to `{"primary_position": None, "secondary_positions": [], "preferred_foot": None}` and `coach_profile` to `{"specialization": None, "experience_years": None, "bio": None}`.

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_users_and_auth_services.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/services/passwords.py app/services/email.py app/repositories/auth_tokens.py app/repositories/users.py tests/test_users_and_auth_services.py
git commit -m "feat: add password/email services, auth tokens, and canonical user repository"
```

---

### Task 3: Hybrid Auth API (`/auth/*`) & `user_id` Dependencies

**Files:**
- Modify: `app/api/auth.py`
- Modify: `app/api/dependencies.py`
- Modify: `app/api/routers/auth.py`
- Test: `tests/test_hybrid_auth_api.py`

**Interfaces:**
- Consumes: `UserRepository`, `AuthTokenRepository`, `passwords`, `email` from Task 2; `Settings` from Task 1.
- Produces:
  - `app/api/auth.py`: `create_access_token(user_id: ObjectId | str, is_super_admin: bool, secret: str, expires_days: int = 30) -> str`, `decode_access_token(token: str, secret: str) -> dict`, `verify_google_id_token(id_token_str: str, client_id: str) -> dict` (returns `{sub, email, email_verified, name, picture}`).
  - `app/api/dependencies.py`: `get_current_user` → full live user `dict` (with `"id": str(doc["_id"])` and computed `"is_super_admin": bool`), `get_optional_user` → `dict | None`, `require_verified_user` → raises `403` (`EMAIL_NOT_VERIFIED`) if user has unverified email and neither `google_id` nor `telegram_id`, `require_admin` → checks `user["is_super_admin"]`.
  - `app/api/routers/auth.py`: all `/auth/*` endpoints from Spec §8.

- [ ] **Step 1: Write failing tests in `tests/test_hybrid_auth_api.py`**

Cover via `TestClient(app)` with mocked MongoDB/Google/SMTP:
- `test_register_verify_login_and_unverified_gate`: `POST /auth/register` with `"Mixed@Case.com "` returns `200` + JWT (`email_verified: false`); duplicate `"mixed@case.com"` returns `409`; `POST /auth/verify-email` marks verified; `POST /auth/login` with wrong password returns `401`, with correct password returns `200` + JWT containing `sub = str(user_id)`.
- `test_forgot_and_reset_password`: `POST /auth/forgot-password` returns `200` for both existing and non-existing emails; `POST /auth/reset-password` updates hash so new password logs in and old fails.
- `test_google_login_new_verified_merge_and_unverified_409`: new Google user created with `email_verified=True`; existing verified email user links `google_id` seamlessly; existing unverified email user gets `409 Conflict`.
- `test_tma_and_widget_return_canonical_user_id_jwt`: both `POST /auth/tma` and `POST /auth/widget` return JWT whose `sub` is a 24-char hex `ObjectId` matching `user["id"]`.
- `test_account_linking_telegram_token_google_email_and_conflicts`: `POST /auth/link/telegram-token` returns `deep_link` starting with `https://t.me/<bot>?start=link_`; `POST /auth/link/google` returns `409` if `google_id` belongs to another user; `DELETE /auth/link/google` returns `400` if it is the sole login method.
- `test_auth_config_returns_google_and_bot_settings`: `GET /auth/config` returns `bot_username`, `webapp_url`, `google_client_id`, `providers`.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_hybrid_auth_api.py -v`
Expected: FAIL (404 / signature mismatch).

- [ ] **Step 3: Implement `app/api/auth.py`, `app/api/dependencies.py`, and `app/api/routers/auth.py`**

- `app/api/auth.py`: keep `validate_init_data` and `validate_widget_data`, update `create_access_token` to emit `{"sub": str(user_id), "is_super_admin": bool(is_super_admin), "exp": ...}`, add `verify_google_id_token` wrapping `google.oauth2.id_token.verify_oauth2_token` (requiring `email_verified is True`).
- `app/api/dependencies.py`: `get_current_user` reads `payload["sub"]`, validates `ObjectId.is_valid`, loads user via `UserRepository(get_db()).get_by_id(sub)`, raises `401` if missing or inactive, attaches `is_super_admin = bool(doc.get("is_super_admin") or (doc.get("telegram_id") in settings.admin_ids))` and `id = str(doc["_id"])`. Add `require_verified_user`.
- `app/api/routers/auth.py`: implement all 16 endpoints from Spec §8; add in-memory 60-second cooldown for `/auth/resend-verification`; serialize `user` safely (never exposing `password_hash`).

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_hybrid_auth_api.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/auth.py app/api/dependencies.py app/api/routers/auth.py tests/test_hybrid_auth_api.py
git commit -m "feat: implement hybrid auth API and canonical user_id JWT dependencies"
```

---

### Task 4: Clubs, Multi-Roles, Invites, Chat Linking & Club Permissions

**Files:**
- Create: `app/repositories/clubs.py`
- Create: `app/repositories/club_memberships.py`
- Create: `app/repositories/club_invites.py`
- Create: `app/services/club_permissions.py`
- Modify: `app/repositories/chats.py`
- Test: `tests/test_clubs_repos_and_permissions.py`

**Interfaces:**
- Consumes: `ObjectId`, canonical `users._id`.
- Produces:
  - `app/services/club_permissions.py`: `VALID_CLUB_ROLES = ("owner", "manager", "coach", "player")`, `has_club_role(membership: dict | None, roles: tuple[str, ...]) -> bool`, `can_manage_club_games(membership, is_super_admin=False) -> bool`, `can_manage_requests(membership, is_super_admin=False) -> bool`, `can_assign_roles(actor_membership, target_roles: list[str], existing_target_roles: list[str] | None, is_super_admin=False) -> bool`, `can_remove_member(actor_membership, target_membership, is_super_admin=False) -> bool`, `can_create_invite_with_roles(actor_membership, default_roles: list[str], is_super_admin=False) -> bool`, `can_manage_club_settings(membership, is_super_admin=False) -> bool`, `can_link_club_chats(membership, is_super_admin=False) -> bool`.
  - `ClubRepository(db)`: `generate_slug(name: str) -> str`, `async create_club(...) -> dict`, `async get_by_id(club_id) -> dict | None`, `async get_by_slug(slug: str) -> dict | None`, `async get_by_id_or_slug(ref: str) -> dict | None`, `async list_public(q=None, city=None, limit=20, offset=0) -> list[dict]`, `async update_club(club_id, updates: dict) -> dict | None`, `async archive_club(club_id) -> None`.
  - `ClubMembershipRepository(db)`: `async create_membership(club_id, user_id, roles, status, joined_via, invited_by=None, approved_by=None) -> dict`, `async get(club_id, user_id) -> dict | None`, `async get_by_id(membership_id) -> dict | None`, `async list_by_user(user_id, statuses=None) -> list[dict]`, `async list_by_club(club_id, status="active") -> list[dict]`, `async count_active_by_club(club_id) -> int`, `async list_active_club_ids_for_user(user_id) -> set[ObjectId]`, `async get_shared_club_ids(user_a: ObjectId, user_b: ObjectId) -> list[ObjectId]`, `async list_users_sharing_club_with(viewer_id: ObjectId, candidate_ids: list[ObjectId]) -> set[ObjectId]`, `async update_roles(club_id, user_id, roles: list[str]) -> dict` (enforces last-owner invariant), `async set_status(membership_id, status: str, approved_by: ObjectId | None = None) -> dict`, `async remove_member(club_id, user_id, new_status="left") -> dict` (enforces last-owner invariant).
  - `ClubInviteRepository(db)`: `async create_invite(club_id, created_by, default_roles, max_uses=None, expires_at=None) -> dict`, `async get_by_token(token: str) -> dict | None`, `async list_active(club_id) -> list[dict]`, `async revoke(club_id, invite_id) -> bool`, `async consume_invite(token: str) -> dict` (atomic check of `is_active`, `expires_at`, and `uses_count < max_uses`; raises `InviteExpiredOrExhaustedError`).
  - `ChatRepository(db)` updated to `member_user_ids: list[ObjectId]`, `added_by: ObjectId | None`, `club_id: ObjectId | None`, plus `async link_to_club(chat_id: int, club_id: ObjectId) -> dict` (raises `ChatAlreadyLinkedError` if linked to another club), `async unlink_from_club(chat_id: int, club_id: ObjectId) -> bool`, `async list_by_club(club_id: ObjectId) -> list[dict]`, `async get_by_chat_id(chat_id: int) -> dict | None`.

- [ ] **Step 1: Write failing tests in `tests/test_clubs_repos_and_permissions.py`**

Cover:
- `test_club_role_permission_matrix`: verify every cell of Spec §5.2 (`manager` can assign `player`/`coach` and create `player`/`coach` invites, cannot assign `manager`/`owner` or remove `manager` or edit club settings; `owner` can do all; `coach`/`player` cannot manage).
- `test_last_owner_guard_blocks_demotion_and_removal`: single `owner` cannot have `owner` removed from `roles` and cannot be removed/left (`LastOwnerError`); adding a second `owner` allows demoting/removing the first.
- `test_invite_atomic_consumption_respects_max_uses_and_expiry` *(Review Focus #3)*: invite with `max_uses=1` succeeds once, second call raises `InviteExpiredOrExhaustedError`; expired invite raises `InviteExpiredOrExhaustedError`.
- `test_chat_linking_one_chat_max_one_club_and_one_club_many_chats`: linking two chats `-1001`, `-1002` to Club A succeeds and `list_by_club(A)` returns both; linking `-1001` to Club B raises `ChatAlreadyLinkedError`; after unlinking from Club A, linking to Club B succeeds.
- `test_shared_club_ids_only_counts_active_memberships`: `pending`/`left` memberships do NOT count as shared clubs.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_clubs_repos_and_permissions.py -v`
Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement club permissions, repositories, and update `ChatRepository`**

- Use an in-memory transliteration helper (Cyrillic → Latin + `[a-z0-9-]`) for `ClubRepository.generate_slug`.
- Implement atomic `consume_invite` using `find_one_and_update` with `$and` query on `is_active: True`, `$or` on `expires_at` (`None` or `> now`), and `$expr` / `$or` on `max_uses` (`None` or `uses_count < max_uses`) + `$inc: {"uses_count": 1}`.
- Update `ChatRepository` to store `member_user_ids: list[ObjectId]` and `added_by: ObjectId | None`.

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_clubs_repos_and_permissions.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/repositories/clubs.py app/repositories/club_memberships.py app/repositories/club_invites.py app/services/club_permissions.py app/repositories/chats.py tests/test_clubs_repos_and_permissions.py
git commit -m "feat: add club, membership, invite, chat-linking repos and role permissions"
```

---

### Task 5: Privacy Service (`Игрок N`) & Users Profile Router (`/users/*`)

**Files:**
- Create: `app/services/privacy.py`
- Create: `app/api/routers/users.py`
- Modify: `app/main.py` (mount `users_router` at `/users`)
- Test: `tests/test_privacy_and_users_api.py`

**Interfaces:**
- Consumes: `UserRepository` (Task 2), `ClubMembershipRepository` (Task 4), `get_current_user` (Task 3).
- Produces:
  - `app/services/privacy.py`:
    - `VALID_POSITIONS = ("GK", "DEF", "MID", "FWD")`
    - `VALID_FEET = ("right", "left", "both")`
    - `async get_visible_user_ids(db, viewer: dict | None, target_user_ids: list[ObjectId]) -> set[ObjectId]`
    - `async can_view_user_profile(db, viewer: dict | None, target_user_id: ObjectId) -> tuple[bool, list[ObjectId]]` (returns `(allowed, shared_club_ids)`)
    - `async serialize_roster_for_viewer(db, participants: list[dict], viewer: dict | None, users_by_id: dict[ObjectId, dict] | None = None) -> list[dict]` — assigns deterministic `Игрок 1`, `Игрок 2`, … for every hidden player AND every friend whose `added_by_user_id` is hidden (`is_masked: True`, `user_id: None`, `added_by_user_id: None`, `primary_position: None`, `secondary_positions: []`, `avatar_url: None`).
    - `serialize_public_profile(user_doc: dict, shared_clubs: list[dict]) -> dict` — returns safe profile fields only (never `email`, `telegram_id`, `telegram_username`, `password_hash`, `google_id`).
  - `app/api/routers/users.py`: `GET /users/me/profile`, `PATCH /users/me/profile`, `GET /users/{user_id}`.

- [ ] **Step 1: Write failing tests in `tests/test_privacy_and_users_api.py`**

Cover:
- `test_profile_position_validation_rejects_duplicate_and_overflow` *(Review Focus #1)*: `PATCH /users/me/profile` with `primary_position="GK", secondary_positions=["GK", "DEF"]` returns `422`; with 4 secondary positions returns `422`; with `primary_position="GK", secondary_positions=["DEF"]` returns `200` and persists.
- `test_get_user_profile_privacy_matrix`:
  - Guest (`no auth`) → `401`.
  - Authenticated user with NO shared active club → `403`.
  - Authenticated user with `pending` membership in same club → `403`.
  - Authenticated user with shared `active` club → `200`, includes `display_name`, `player_profile`, `coach_profile`, `shared_clubs`, and strictly omits `email`, `telegram_id`, `password_hash`, `google_id`.
  - Self and `is_super_admin=True` → `200`.
- `test_roster_masking_hides_outsiders_and_their_friends` *(Review Focus #4)*: in a 3-slot roster `[club_mate, outsider, friend_of_outsider("Саша")]`, viewer sees `club_mate` with real name/positions/`is_masked=False`, and sees `outsider` and `friend_of_outsider` as `"Игрок 2"` and `"Игрок 3"` with `is_masked=True`, `user_id=None`, `added_by_user_id=None`, `"Саша"` absent from entire serialized payload.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_privacy_and_users_api.py -v`
Expected: FAIL (`ModuleNotFoundError` / `404`).

- [ ] **Step 3: Implement `app/services/privacy.py`, `app/api/routers/users.py`, and register router in `app/main.py`**

- In `users.py`, define Pydantic models `PlayerProfileUpdate`, `CoachProfileUpdate`, `UserProfileUpdateRequest` validating `primary_position`, `secondary_positions` (unique, ≤3, disjoint from `primary_position`), `preferred_foot`, `experience_years` (`0..80`).
- Mount `app.include_router(users_router, prefix="/users")` in `app/main.py`.

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_privacy_and_users_api.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/services/privacy.py app/api/routers/users.py app/main.py tests/test_privacy_and_users_api.py
git commit -m "feat: add player privacy masking service and /users profile endpoints"
```

---

### Task 6: Clubs REST API (`/clubs/*`)

**Files:**
- Create: `app/api/routers/clubs.py`
- Modify: `app/main.py` (mount `clubs_router` at `/clubs`)
- Test: `tests/test_clubs_api.py`

**Interfaces:**
- Consumes: `ClubRepository`, `ClubMembershipRepository`, `ClubInviteRepository`, `ChatRepository`, `club_permissions` (Task 4); `UserRepository` (Task 2); `get_current_user`, `get_optional_user`, `require_verified_user` (Task 3).
- Produces: all `/clubs/*` endpoints from Spec §8 (`GET /clubs`, `GET /clubs/my`, `POST /clubs`, `GET /clubs/{club_id_or_slug}`, `PATCH /clubs/{club_id}`, `DELETE /clubs/{club_id}`, `POST /clubs/{club_id}/join-request`, `GET /clubs/{club_id}/requests`, `POST /clubs/{club_id}/requests/{membership_id}/approve`, `POST /clubs/{club_id}/requests/{membership_id}/reject`, `GET /clubs/{club_id}/members`, `PATCH /clubs/{club_id}/members/{user_id}`, `DELETE /clubs/{club_id}/members/{user_id}`, `POST /clubs/{club_id}/invites`, `GET /clubs/{club_id}/invites`, `DELETE /clubs/{club_id}/invites/{invite_id}`, `GET /clubs/invites/{token}`, `POST /clubs/invites/{token}/accept`, `GET /clubs/{club_id}/chats`, `POST /clubs/{club_id}/chats`, `DELETE /clubs/{club_id}/chats/{chat_id}`).

- [ ] **Step 1: Write failing tests in `tests/test_clubs_api.py`**

Cover:
- `test_create_club_requires_verified_user_and_grants_owner_player`: unverified email user gets `403`; verified user gets `201` with `roles=["owner", "player"]` and generated `slug`.
- `test_public_vs_private_club_visibility_and_join_request_flow`: `GET /clubs` returns only `public` clubs; `GET /clubs/{private_slug}` returns `404` to outsiders; `POST /clubs/{public_id}/join-request` creates `pending`, `manager` approves → `active` with `["player"]`, outsider cannot list `GET /clubs/{id}/members` (`403`).
- `test_invite_preview_accept_and_idempotency` *(Review Focus #3)*: `GET /clubs/invites/{token}` works without auth and exposes club name/roles only; `POST /clubs/invites/{token}/accept` enrolls user with invite's `default_roles=["coach"]`; already-active member calling `accept` returns `200` idempotently without incrementing `uses_count`; exhausted invite returns `410`.
- `test_member_role_updates_and_last_owner_protection`: `manager` can assign `["coach", "player"]`, gets `403` when assigning `["manager"]`; `owner` demoting self as sole owner gets `400`.
- `test_club_chat_linking_and_conflict`: `owner` links 2 Telegram chats to club; linking a chat already bound to another club returns `409`; unlinking succeeds.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_clubs_api.py -v`
Expected: FAIL (`ModuleNotFoundError` / `404`).

- [ ] **Step 3: Implement `app/api/routers/clubs.py` and mount in `app/main.py`**

- Declare static paths (`/my`, `/invites/{token}`, `/invites/{token}/accept`) BEFORE dynamic `/{club_id_or_slug}` in `clubs.py` so FastAPI never shadows them.
- On `approve` / `reject` / role promotion, call an optional hook `trigger_dm_notification(...)` (no-op until Task 9 wires the live DM service, or stubbed cleanly).

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_clubs_api.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/routers/clubs.py app/main.py tests/test_clubs_api.py
git commit -m "feat: implement /clubs REST API with roles, requests, invites, and chat linking"
```

---

### Task 7: Canonical `user_id` Migration of Games, Participants, Payments & Access Control

**Files:**
- Modify: `app/repositories/games.py`
- Modify: `app/repositories/participants.py`
- Modify: `app/repositories/payments.py`
- Modify: `app/services/permissions.py`
- Modify: `app/services/game_access.py`
- Modify: `app/services/chat_access.py`
- Test: `tests/test_canonical_games_and_access.py`

**Interfaces:**
- Consumes: `UserRepository` (Task 2), `ClubMembershipRepository`, `ChatRepository`, `club_permissions` (Task 4).
- Produces:
  - `GameRepository(db)`: `create_game(..., created_by: ObjectId, club_id: ObjectId | None = None, ...)` initializes `co_organizers: []`, `dm_messages: []`; adds `async list_by_club(club_id: ObjectId, statuses=None) -> list[dict]`, `async add_dm_message(game_id: str, user_id: ObjectId, telegram_id: int, message_id: int, venue_message_id: int | None = None) -> None`, `async remove_dm_message(game_id: str, user_id: ObjectId) -> None`, `async list_for_user(user_id: ObjectId, club_ids: list[ObjectId], ...) -> list[dict]`.
  - `ParticipantRepository(db)`: `join_player(game: dict, user: dict) -> dict` (uses `user["_id"]` and `user["display_name"]`, works for web-only users with `telegram_id=None`), `decline_player(game: dict, user_id: ObjectId) -> dict | None`, `get_player(game_id: str, user_id: ObjectId) -> dict | None`, `add_friend(game: dict, added_by_user: dict, friend_name: str) -> dict`, `remove_friend(game: dict, participant_id: str, requester_user_id: ObjectId, is_manager: bool = False) -> bool`, `count_friends_by_user(game_id: str, user_id: ObjectId) -> int`, `list_friends_by_user(game_id: str, user_id: ObjectId) -> list[dict]`.
  - `PaymentRepository(db)`: all audit updates accept `updated_by_user_id: ObjectId | None`.
  - `app/services/permissions.py`: `is_super_admin(user: dict | None) -> bool`, `is_game_owner(user_id: ObjectId, game: dict | None) -> bool`, `is_co_organizer(user_id: ObjectId, game: dict | None) -> bool`, `can_manage_game(user: dict | None, game: dict | None, club_membership: dict | None = None) -> bool` (returns `True` for super-admin, game owner, co-organizer, or club `owner`/`manager`), `can_manage_organizers(user: dict | None, game: dict | None, club_membership: dict | None = None) -> bool`.
  - `app/services/game_access.py`: `async can_access_game(db, game: dict, user: dict | None, *, participants=None, invite_token=None, bot=None) -> tuple[bool, bool]` (grants access to private club games for any active member of `game["club_id"]`, plus participants, managers, invite token holders, and linked Telegram chat members).

- [ ] **Step 1: Write failing tests in `tests/test_canonical_games_and_access.py`**

Cover:
- `test_web_only_and_telegram_users_share_game_roster_and_reserve_promotion`: a web-only user (`telegram_id=None`) and a Telegram user join a `max_players=1` game; web-only user gets `confirmed`, Telegram user gets `reserve`; web-only user declines → Telegram user promotes to `confirmed`; web-only user adds a friend (`added_by_user_id == web_user["_id"]`).
- `test_club_manager_can_manage_club_game_and_member_can_view_private_club_game`: private game with `club_id=C`: active club `player` gets `can_access_game == (True, False)` and `can_manage_game == False`; club `manager` gets `can_manage_game == True`; outsider gets `(False, False)`.
- `test_dm_messages_add_and_remove_on_game`: `add_dm_message` stores `{user_id, telegram_id, message_id}` and `remove_dm_message` removes it idempotently.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_canonical_games_and_access.py -v`
Expected: FAIL (signature/field mismatch on `telegram_id` vs `user_id`).

- [ ] **Step 3: Refactor `games.py`, `participants.py`, `payments.py`, `permissions.py`, `game_access.py`, and `chat_access.py` to canonical `user_id`**

- Keep atomic roster locks (`_get_roster_lock`) and `last_position`/`first_position` ordering intact in `ParticipantRepository`.
- In `chat_access.py`, translate between `user["telegram_id"]` (for Telegram `get_chat_member` API call) and `user["_id"]` (for `chats.member_user_ids` storage).

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_canonical_games_and_access.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/repositories/games.py app/repositories/participants.py app/repositories/payments.py app/services/permissions.py app/services/game_access.py app/services/chat_access.py tests/test_canonical_games_and_access.py
git commit -m "refactor: migrate games, participants, payments, and access services to canonical user_id"
```

---

### Task 8: Games & Admin API Routers (`/games/*`, `/admin/*`) with Club Context & Privacy

**Files:**
- Modify: `app/api/routers/games.py`
- Modify: `app/api/routers/admin.py`
- Modify: `app/api/dependencies.py` (update `require_game_manager` and `require_game_owner` to pass club membership to `permissions.py`)
- Test: `tests/test_games_api_v2.py`

**Interfaces:**
- Consumes: Task 5 (`privacy.serialize_roster_for_viewer`), Task 6/4 (`ClubMembershipRepository`, `ClubRepository`), Task 7 (`GameRepository`, `ParticipantRepository`, `PaymentRepository`, `permissions`, `game_access`).
- Produces:
  - `/games/*` endpoints mounted at root without `/api/`, supporting `club_id` on `POST /games` and `GET /games/my?club_id=...`, masking every participant list through `privacy.serialize_roster_for_viewer`, returning `club_id` and `club_name` on game cards, and allowing web-only users to join/decline/manage friends/confirm payments.
  - `/admin/*` endpoints mounted at root without `/api/`, using `user_id: ObjectId` for co-organizers, player management, and payment overrides.

- [ ] **Step 1: Write failing tests in `tests/test_games_api_v2.py`**

Cover:
- `test_public_game_masks_participants_and_friends_for_guest_and_outsider` *(Review Focus #4)*: `GET /games/public` and `GET /games/{id}` return `"Игрок 1"`, `"Игрок 2"` (`is_masked: true`, `user_id: null`) to unauthenticated visitors and non-club-mates, while returning real `display_name`, `user_id`, and `primary_position` to an active club mate.
- `test_create_club_game_checks_club_role_and_filters_by_club`: club `player` creating game with `club_id` gets `403`; club `manager` gets `200`/`201`; `GET /games/my?club_id=...` returns only that club's games.
- `test_web_only_user_full_game_lifecycle`: web-only user joins game, adds friend (when allowed), toggles payment status in `payment_collection` without needing `telegram_id`.
- `test_co_organizer_management_uses_user_id`: adding/removing co-organizers via `user_id` string works cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_games_api_v2.py -v`
Expected: FAIL.

- [ ] **Step 3: Update `app/api/dependencies.py`, `app/api/routers/games.py`, and `app/api/routers/admin.py`**

- In `dependencies.py`: `require_game_manager` and `require_game_owner` load the user's `club_membership` when `game.get("club_id")` is set and pass it to `can_manage_game` / `can_manage_organizers`.
- In `games.py`: accept optional `club_id: str | None = None` in create payload (verify user has `owner`/`manager` role in that club or is super-admin; require `require_verified_user` when `is_public=True`); serialize every participant list via `serialize_roster_for_viewer`; expose `club_id` and `club_name` on responses.
- In `admin.py`: switch all `telegram_id` lookups and parameters to `user_id` (`ObjectId`), keeping clean `400` validation for invalid ObjectIds.

- [ ] **Step 4: Run test to verify it passes**

Run: `./.venv/bin/pytest tests/test_games_api_v2.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/dependencies.py app/api/routers/games.py app/api/routers/admin.py tests/test_games_api_v2.py
git commit -m "feat: update /games and /admin routers for canonical user_id, clubs, and privacy masking"
```

---

### Task 9: DM Cards & Notifications Service + Telegram Bot Migration to `user_id`

**Files:**
- Create: `app/services/dm_notifications.py`
- Modify: `app/api/sync.py`
- Modify: `app/bot/handlers.py`
- Modify: `app/bot/keyboards.py`
- Modify: `app/services/render.py`
- Modify: `app/services/activity_notifications.py`
- Modify: `app/services/scheduler.py`
- Modify: `app/api/routers/clubs.py` & `app/api/routers/games.py` (wire DM triggers)
- Test: `tests/test_dm_delivery_and_bot_linking.py`

**Interfaces:**
- Consumes: `UserRepository`, `AuthTokenRepository` (Task 2), `ClubMembershipRepository`, `ChatRepository` (Task 4), `GameRepository`, `ParticipantRepository`, `PaymentRepository` (Task 7).
- Produces:
  - `app/services/dm_notifications.py`:
    - `async broadcast_club_game_cards(bot, db, game: dict) -> dict` (sends interactive game card to every active club member with `telegram_id != None`, `bot_started == True`, `notify_dm_games == True`; saves to `game.dm_messages`; paced via `asyncio.Semaphore(5)` + 50ms sleep; handles `TelegramRetryAfter` and `TelegramForbiddenError`).
    - `async update_dm_game_cards(bot, db, game: dict, text: str, reply_markup) -> None` (live-updates all `game.dm_messages` with same rate limiting and error pruning).
    - `async notify_user_dm(bot, db, user_id: ObjectId, text: str) -> bool` (checks `bot_started`, sends message, handles `TelegramForbiddenError` → `set_bot_started(False)`).
  - `app/api/sync.py`: adds `trigger_dm_broadcast(game_id: str) -> None` and `trigger_dm_notification(user_id: ObjectId, text: str) -> None` tracked in `_background_tasks`.

- [ ] **Step 1: Write failing tests in `tests/test_dm_delivery_and_bot_linking.py`**

Cover:
- `test_broadcast_club_game_cards_sends_to_bot_started_members_outside_groups`: 3 club members (A: `bot_started=True, notify_dm_games=True`; B: `bot_started=False`; C: `notify_dm_games=False`, plus web-only D: `telegram_id=None`) → only A receives interactive card and is saved in `game.dm_messages`.
- `test_dm_broadcast_and_update_handles_blocked_bot_without_aborting` *(Review Focus #5)*: member 1 raises `TelegramForbiddenError`, member 2 succeeds → member 1 gets `bot_started=False` and removed from `dm_messages`, member 2 still receives card/update.
- `test_dm_broadcast_retries_once_on_retry_after`: `TelegramRetryAfter(retry_after=0)` triggers one retry and succeeds.
- `test_bot_start_link_token_binds_telegram_and_sets_bot_started`: `/start link_<raw_token>` links `tg_user.id` to existing web user, marks `bot_started=True`, consumes token; second attempt or occupied `telegram_id` replies with conflict message.
- `test_bot_new_game_in_linked_chat_inherits_club_id_and_uses_user_id`: `/new_game` in a chat linked to Club X creates game with `club_id=X`, `created_by=db_user["_id"]`, and triggers DM broadcast to club members.
- `test_bot_join_decline_friend_payment_uses_canonical_user_id`: bot callbacks resolve `tg_user → db_user["_id"]` and mutate `participants`/`payments` via `user_id`.

- [ ] **Step 2: Run test to verify it fails**

Run: `./.venv/bin/pytest tests/test_dm_delivery_and_bot_linking.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `dm_notifications.py`, update `sync.py`, bot handlers/keyboards/render/scheduler, and wire club/game triggers**

- In `app/bot/handlers.py`:
  - Add helper `_resolve_user(db, tg_user, *, mark_bot_started: bool = False) -> dict`.
  - Update `/start` handler to set `bot_started = True` and parse `link_<token>` payload via `AuthTokenRepository.consume_token` + `UserRepository.link_telegram`.
  - Update `update_game_message(bot, game)` to also call `update_dm_game_cards(bot, db, game, text, markup)`.
  - Update `/new_game` and callback handlers to use `db_user["_id"]` and inherit `chat.club_id` when present.
  - Keep `callback_data` payloads ≤ 64 bytes.
- In `app/services/render.py`: render participant names from `display_name` (works identically for Telegram and web-only players, linking to `t.me` only if user has Telegram handle or plain bold name otherwise).
- In `app/api/routers/clubs.py` and `games.py`: invoke `trigger_dm_notification` on join-request approve/reject & role promotion, and `trigger_dm_broadcast` when a club game is created/published.
- Update or remove obsolete pre-v2 tests in `tests/` that hardcode `/api/...` or integer `telegram_id` as `created_by`, so the entire `pytest` suite stays green.

- [ ] **Step 4: Run tests to verify they pass**

Run: `./.venv/bin/pytest tests/test_dm_delivery_and_bot_linking.py -v`
Expected: PASS.
Then run full backend suite: `./.venv/bin/pytest -v`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add app/services/dm_notifications.py app/api/sync.py app/bot/ app/services/render.py app/services/activity_notifications.py app/services/scheduler.py app/api/routers/clubs.py app/api/routers/games.py tests/
git commit -m "feat: add DM game card delivery and migrate Telegram bot to canonical user_id"
```

---

### Task 10: Frontend Core — Router, API Client (No `/api/`), Hybrid Auth & Auth Pages

**Files:**
- Modify: `frontend/package.json`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/hooks/useAuth.tsx`
- Modify: `frontend/src/hooks/useAppConfig.ts`
- Create: `frontend/src/types/domain.ts`
- Create: `frontend/src/components/CabinetLayout.tsx`
- Create: `frontend/src/pages/LoginPage.tsx`
- Create: `frontend/src/pages/RegisterPage.tsx`
- Create: `frontend/src/pages/VerifyEmailPage.tsx`
- Create: `frontend/src/pages/ResetPasswordPage.tsx`
- Create: `frontend/src/pages/InviteAcceptPage.tsx`
- Modify: `frontend/src/components/Navbar.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `/auth/*` and `/clubs/invites/{token}` endpoints (Tasks 3 & 6).
- Produces:
  - `frontend/src/types/domain.ts`: TypeScript types `User`, `PlayerProfile`, `CoachProfile`, `PositionCode` (`"GK" | "DEF" | "MID" | "FWD"`), `ClubRole` (`"owner" | "manager" | "coach" | "player"`), `ClubSummary`, `ClubDetail`, `ClubMember`, `ClubInvite`, `GameParticipant` (with `is_masked: boolean`).
  - `useAuth()` exposing `{ user, loading, isAdmin, loginWithEmail, registerWithEmail, loginWithGoogle, loginWithWidget, logout, refreshUser }`.
  - `CabinetLayout` rendering desktop sidebar + mobile/TMA bottom tab bar (`Обзор`, `Клубы`, `Игры`, `Профиль`) and email-verification reminder banner when needed.

- [ ] **Step 1: Install `react-router-dom` in `frontend`**

Run: `npm --prefix frontend install react-router-dom`
Expected: `react-router-dom` added to `frontend/package.json` and `package-lock.json`.

- [ ] **Step 2: Update `client.ts`, `useAppConfig.ts`, `useAuth.tsx`, and create `types/domain.ts`**

- In `frontend/src/api/client.ts`: update `AUTH_LOGIN_ENDPOINTS` to `new Set(["/auth/tma", "/auth/widget", "/auth/login", "/auth/register", "/auth/google"])`; confirm every call uses `API_BASE` + root path without `/api/`.
- In `useAppConfig.ts`: call `/auth/config` and expose `google_client_id`, `bot_username`, `webapp_url`, `providers`.
- In `useAuth.tsx`: call `/auth/tma`, `/auth/me`, `/auth/login`, `/auth/register`, `/auth/google`, `/auth/widget`; store `User` with `id: string`, `display_name`, `email`, `email_verified`, `telegram_id`, `bot_started`, `notify_dm_games`, `is_super_admin`, `player_profile`, `coach_profile`.

- [ ] **Step 3: Build Auth Pages, `InviteAcceptPage`, `CabinetLayout`, updated `Navbar`, and `App.tsx` routes**

- `LoginPage`: Email + password form, Google Sign-In button (loading Google Identity Services script when `google_client_id` is configured), Telegram Login Widget, "Forgot password?" link; preserves `?next=...` redirect after login.
- `RegisterPage`: Display name + Email + Password (≥8 chars) → redirects to `?next` or `/cabinet`.
- `VerifyEmailPage`: reads `?token=...`, calls `POST /auth/verify-email`, shows confirmation + link to `/cabinet`.
- `ResetPasswordPage`: supports both requesting reset email (no token) and setting new password (with `?token=...`).
- `InviteAcceptPage` (`/invite/:token`): fetches `GET /clubs/invites/:token`; if unauthenticated, shows club preview + CTA to `/login?next=/invite/:token` or `/register?next=/invite/:token`; if authenticated, offers "Вступить в клуб" calling `POST /clubs/invites/:token/accept` → redirects to `/cabinet/clubs/:clubId`.
- `App.tsx`: wires `BrowserRouter` with all public & protected `/cabinet/*` routes from Spec §9, preserving TMA auto-navigation to `/cabinet` and `start_param` game deep-links.

- [ ] **Step 4: Verify TypeScript compilation and Vite production build**

Run: `npm --prefix frontend run build`
Expected: `tsc && vite build` exits 0 with zero errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/package.json frontend/package-lock.json frontend/src/
git commit -m "feat(frontend): add router, root API client, hybrid auth, and cabinet layout"
```

---

### Task 11: Frontend Public Catalog & Clubs Management UI

**Files:**
- Create: `frontend/src/components/PositionBadges.tsx`
- Create: `frontend/src/components/CreateClubModal.tsx`
- Create: `frontend/src/pages/PublicClubsPage.tsx`
- Create: `frontend/src/pages/PublicClubDetailPage.tsx`
- Create: `frontend/src/pages/CabinetDashboardPage.tsx`
- Create: `frontend/src/pages/MyClubsPage.tsx`
- Create: `frontend/src/pages/ClubWorkspacePage.tsx`
- Modify: `frontend/src/pages/PublicSchedule.tsx`
- Modify: `frontend/src/App.tsx` (connect pages to routes)

**Interfaces:**
- Consumes: `domain.ts`, `useAuth`, `apiRequest` (Task 10); `/clubs/*` and `/games/public` endpoints (Tasks 6 & 8).
- Produces:
  - `PositionBadges`: renders `primary_position` + `secondary_positions` in Russian (`Вратарь`, `Защита`, `Полузащита`, `Нападение`, e.g. `Вратарь / Защита`).
  - Full Club Workspace UI with tabs: **Игры**, **Состав и роли**, **Управление** (join requests approve/reject, invite generator with selectable `default_roles`, Telegram chat linker showing linked & available chats, club settings).

- [ ] **Step 1: Implement `PositionBadges`, `CreateClubModal`, Public Club pages, and updated `PublicSchedule`**

- In `PublicSchedule.tsx`: switch API calls to `/games/public`; render masked participants (`is_masked === true`) cleanly as plain `"Игрок N"` text (not clickable).
- In `PublicClubsPage.tsx` (`/clubs`): search input (`q`), city filter, club cards linking to `/clubs/:slug`.
- In `PublicClubDetailPage.tsx` (`/clubs/:slug`): shows club info + "Подать заявку" (or "Перейти в кабинет клуба" if already `active`, or "Заявка на рассмотрении" if `pending`).

- [ ] **Step 2: Implement `CabinetDashboardPage`, `MyClubsPage`, and `ClubWorkspacePage`**

- `CabinetDashboardPage` (`/cabinet`): upcoming games across user's clubs, quick list of my clubs, dismissible onboarding cards if `player_profile.primary_position` is null or `!user.bot_started` ("Подключи Telegram, чтобы получать карточки игр в ЛС").
- `MyClubsPage` (`/cabinet/clubs`): grid of user's clubs with role badges + `CreateClubModal` (disabled with clear message if email unverified).
- `ClubWorkspacePage` (`/cabinet/clubs/:clubId`):
  - Tab **Игры**: lists `GET /games/my?club_id=...`, button "Создать игру клуба" for `owner`/`manager`.
  - Tab **Состав и роли**: lists `GET /clubs/:clubId/members`, displays `PositionBadges` and clickable links to `/cabinet/players/:userId`; inline role checkboxes + remove button for authorized managers/owners.
  - Tab **Управление** (`owner`/`manager` only): pending requests (`Approve` / `Reject`), invite link creator (`default_roles`, `max_uses`, copy link `/invite/:token`, revoke), Telegram chats section (linked chats + attach/detach available chats), club settings form (`owner` only).

- [ ] **Step 3: Verify TypeScript compilation and Vite production build**

Run: `npm --prefix frontend run build`
Expected: exits 0 with zero errors.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/
git commit -m "feat(frontend): add public clubs catalog, dashboard, and club workspace UI"
```

---

### Task 12: Frontend Games Integration, Profiles & Account Linking + Full End-to-End Verification

**Files:**
- Create: `frontend/src/pages/PlayerProfilePage.tsx`
- Create: `frontend/src/pages/MyProfilePage.tsx`
- Modify: `frontend/src/pages/CabinetPage.tsx`
- Modify: `frontend/src/components/CreateGameModal.tsx`
- Modify: `frontend/src/components/RosterList.tsx`
- Modify: `frontend/src/components/FriendsModal.tsx`
- Modify: `frontend/src/components/PaymentBox.tsx`
- Modify: `frontend/src/components/AdminControls.tsx`
- Modify: `frontend/src/components/OrganizersModal.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `/users/*`, `/auth/link/*`, `/games/*`, `/admin/*` endpoints; `PositionBadges` (Task 11).
- Produces: complete frontend with zero `/api/` paths left, clickable club-mate profiles from rosters, full player/coach profile editor, and Web ↔ Telegram / Email / Google account linking UI.

- [ ] **Step 1: Update existing game components to root paths (no `/api/`), `club_id`, and `user_id` + privacy**

- Search `frontend/src/` for any remaining `/api/` strings and replace with root paths (`/games/...`, `/admin/...`, `/auth/...`).
- In `RosterList.tsx`: show `PositionBadges` when `!p.is_masked && p.primary_position`; link `!p.is_masked && p.user_id` to `/cabinet/players/${p.user_id}`; render masked slots as muted `"Игрок N"` with no link.
- In `CreateGameModal.tsx`: add optional Club selector (populated from user's clubs where user is `owner`/`manager`, pre-selected when opened from `ClubWorkspacePage`).
- In `OrganizersModal.tsx`, `PaymentBox.tsx`, `FriendsModal.tsx`, `AdminControls.tsx`: align IDs to `user_id: string` instead of `telegram_id: number`.

- [ ] **Step 2: Implement `PlayerProfilePage` (`/cabinet/players/:userId`) and `MyProfilePage` (`/cabinet/profile`)**

- `PlayerProfilePage`: calls `GET /users/:userId`; displays `display_name`, avatar, city, `PositionBadges`, preferred foot, bio, coach block (if filled), and shared clubs with roles; renders clear "Профиль доступен только одноклубникам" state on `403`.
- `MyProfilePage`:
  - Form 1 (Профиль игрока и тренера): `display_name`, `city`, `bio`, `primary_position` selector (`GK`/`DEF`/`MID`/`FWD`), `secondary_positions` multi-select (auto-disables `primary_position`, max 3), `preferred_foot`, coach fields (`specialization`, `experience_years`, `bio`), `notify_dm_games` toggle → `PATCH /users/me/profile`.
  - Form 2 (Аккаунт и привязки): shows status of Email (with "Подтвердить / Отправить письмо повторно" or "Привязать Email"), Google ("Привязать" / "Отвязать"), Telegram ("Подключить Telegram" calling `POST /auth/link/telegram-token` and opening `deep_link` in new tab + "Я подключил — обновить" button; status indicator "Бот активен / ЛС-уведомления включены").

- [ ] **Step 3: Verify no `/api/` paths remain and run full frontend build + backend test suite**

Run:
1. `grep -rn '"/api/' frontend/src app/ || echo "CLEAN"` → Expected: `CLEAN`.
2. `npm --prefix frontend run build` → Expected: exits 0.
3. `./.venv/bin/pytest -v` → Expected: all tests PASS.
4. `./.venv/bin/python -c "import app.main; print('OK')"` → Expected: `OK`.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/
git commit -m "feat(frontend): add player/my profile pages, account linking, and migrate game components"
```
