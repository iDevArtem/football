# Подпроект 1: Фундамент веб-платформы — Гибридные аккаунты, Профили, Клубы с мульти-ролями и Веб-кабинет

**Дата:** 2026-12-09
**Статус:** Черновик на ревью
**Архитектурный подход:** Подход B — единый бэкенд в текущем репозитории с чистой канонической схемой БД на `user_id: ObjectId` (со сбросом старых данных), отдельным API-сабдоменом без префикса `/api/` и полноценным SPA-фронтендом (веб + Telegram Mini App).

---

## 1. Контекст, цели и дорожная карта платформы

Платформа развивается из существующего `football_bot` (Python / FastAPI / aiogram 3 / MongoDB + React / Vite / Tailwind) в полноценную экосистему для любительского и полупрофессионального футбола.

### Дорожная карта (4 подпроекта)
1. **Подпроект 1 (этот документ): Фундамент** — каноническая модель на `user_id`, гибридная авторизация (Email+пароль, Google, Telegram + связывание), профили с амплуа игрока и блоком тренера, клубы с мульти-ролями, привязка Telegram-чатов, жёсткая приватность профилей (`Игрок N`), доставка интерактивных карточек и уведомлений в ЛС бота, полноценный веб-сайт и Личный кабинет.
2. **Подпроект 2: Рейтинги и взаимное голосование** — базовые и кастомные показатели клуба, самооценка, голосование одноклубников/участников матча, взвешенный расчёт OVR, радар-чарт, MVP матча.
3. **Подпроект 3: Игры 2.0, перетасовка составов и статистика** — авто-балансировка 2–3 команд по OVR, позициям и связкам, drag-and-drop в вебе, протокол матча (счёт, голы, ассисты), клубные таблицы.
4. **Подпроект 4: Экономика и маркетплейс** — прайсы и услуги тренеров, условия/ставки игроков (за игру, за гол, вратарь на замену), клубная касса и взаиморасчёты.

### Границы Подпроекта 1 (что НЕ входит сейчас)
- Формулы рейтинга, голосования за скиллы, радар-графики и MVP (Подпроект 2).
- Алгоритм авто-перетасовки составов и протокол голов/ассистов (Подпроект 3).
- Прайс-листы тренеров, коммерческие ставки игроков и клубный кошелёк (Подпроект 4).
- Объединение (merge) двух уже существующих отдельных аккаунтов в один (на данном этапе при конфликте привязки возвращается понятная ошибка `409 Conflict`).

---

## 2. Инфраструктура и API-сабдомен

- **Backend (API + Telegram Bot + Scheduler)** размещается на отдельном сабдомене (например, `https://api.<domain>`).
- **Префикс `/api/` убирается полностью.** Все маршруты монтируются от корня:
  - `/health`
  - `/auth/*`
  - `/users/*`
  - `/clubs/*`
  - `/games/*`
  - `/admin/*`
- Legacy SPA-fallback в `app/main.py` удаляется (фронтенд обслуживается отдельным Nginx-контейнером на основном домене `https://<domain>`).
- **Frontend** обращается к бэкенду через переменную `VITE_API_BASE_URL` (в продакшене `https://api.<domain>`, в локальной разработке `http://localhost:8000`).
- **CORS** в `app/main.py` разрешает origins из `CORS_ORIGINS` (через запятую) + origin из `WEBAPP_URL` + localhost при `CORS_ALLOW_LOCALHOST=true`.
- **Coolify healthcheck** бэкенда меняется с `/api/health` на `/health`.

---

## 3. Каноническая модель данных (MongoDB)

Все внутренние ссылки между документами строятся строго на `user_id: ObjectId` (`users._id`). Поле `telegram_id` хранится в `users` как опциональный внешний идентификатор (и кэшируется только в транспортных записях `games.dm_messages` для отправки в Telegram API). Перед первым запуском новой версии существующая БД очищается.

### 3.1. `users`
```json
{
  "_id": "ObjectId",
  "email": "user@example.com | null",
  "email_verified": false,
  "password_hash": "argon2_hash | null",
  "google_id": "string | null",
  "telegram_id": 123456789,
  "telegram_username": "username | null",
  "bot_started": false,
  "notify_dm_games": true,

  "display_name": "Игорь Петров",
  "first_name": "Игорь",
  "last_name": "Петров | null",
  "avatar_url": "https://... | null",
  "city": "Киев | null",
  "bio": "string | null",

  "player_profile": {
    "primary_position": "GK | DEF | MID | FWD | null",
    "secondary_positions": ["MID"],
    "preferred_foot": "right | left | both | null"
  },
  "coach_profile": {
    "specialization": "string | null",
    "experience_years": 5,
    "bio": "string | null"
  },

  "is_super_admin": false,
  "default_payment_details": {
    "card_number": "",
    "recipient": ""
  },
  "default_location": {
    "title": "",
    "address": "",
    "latitude": 50.45,
    "longitude": 30.52
  },
  "is_active": true,
  "created_at": "ISODate",
  "updated_at": "ISODate"
}
```
**Индексы `users`:**
- `email`: unique, `partialFilterExpression: {"email": {"$type": "string"}}` (хранится строго в lowercase + trimmed).
- `google_id`: unique, `partialFilterExpression: {"google_id": {"$type": "string"}}`.
- `telegram_id`: unique, `partialFilterExpression: {"telegram_id": {"$type": "number"}}`.

**Правила валидации `player_profile`:**
- Допустимые значения позиций: `"GK"` (Вратарь), `"DEF"` (Защита), `"MID"` (Полузащита), `"FWD"` (Нападение).
- `secondary_positions`: уникальные значения из того же списка, максимум 3 элемента, не должно дублировать `primary_position`.

### 3.2. `clubs`
```json
{
  "_id": "ObjectId",
  "name": "FC Podil",
  "slug": "fc-podil",
  "description": "string | null",
  "city": "Киев | null",
  "logo_url": "https://... | null",
  "visibility": "public | private",
  "created_by": "ObjectId (user_id)",

  "default_location": "dict | null",
  "default_hourly_rate": 600,
  "default_duration_minutes": 90,
  "default_max_players": 15,

  "rating_metrics": null,
  "is_active": true,
  "created_at": "ISODate",
  "updated_at": "ISODate"
}
```
**Индексы `clubs`:**
- `slug`: unique.
- `(visibility, is_active, created_at: -1)`.
- `created_by`.

### 3.3. `club_memberships` (Many-to-Many: пользователи ↔ клубы)
```json
{
  "_id": "ObjectId",
  "club_id": "ObjectId",
  "user_id": "ObjectId",
  "roles": ["owner", "player"],
  "status": "active | pending | rejected | left | banned",
  "joined_via": "creator | invite | request | manual | telegram_chat",
  "invited_by": "ObjectId | null",
  "approved_by": "ObjectId | null",
  "created_at": "ISODate",
  "updated_at": "ISODate"
}
```
**Допустимые роли:** `"owner"`, `"manager"`, `"coach"`, `"player"`. Для `status == "active"` массив `roles` обязан быть непустым и содержать уникальные допустимые значения.
**Индексы `club_memberships`:**
- `(club_id, user_id)`: unique.
- `(user_id, status)`.
- `(club_id, status)`.

### 3.4. `club_invites`
```json
{
  "_id": "ObjectId",
  "club_id": "ObjectId",
  "token": "urlsafe_random_string",
  "created_by": "ObjectId (user_id)",
  "default_roles": ["player"],
  "max_uses": 50,
  "uses_count": 0,
  "expires_at": "ISODate | null",
  "is_active": true,
  "created_at": "ISODate"
}
```
**Индексы `club_invites`:**
- `token`: unique.
- `(club_id, is_active)`.

### 3.5. `auth_tokens`
Одноразовые токены для подтверждения почты, сброса пароля и диплинк-привязки Telegram:
```json
{
  "_id": "ObjectId",
  "type": "email_verify | password_reset | telegram_link",
  "user_id": "ObjectId",
  "token_hash": "sha256_hex",
  "target_email": "string | null",
  "expires_at": "ISODate",
  "used_at": "ISODate | null",
  "created_at": "ISODate"
}
```
**Индексы `auth_tokens`:**
- `token_hash`: unique.
- `expires_at`: TTL index (`expireAfterSeconds=0`).
- `(user_id, type)`.

### 3.6. Обновлённые существующие коллекции (перевод на `user_id`)
- **`chats`**:
  - `chat_id: int` (unique), `title`, `type`, `is_active`,
  - `club_id: ObjectId | null` — **1 чат → максимум 1 клуб**; не-уникальный индекс по `club_id` обеспечивает **1 клуб → N чатов**.
  - `added_by: ObjectId | null` (`user_id`), `member_user_ids: list[ObjectId]` (индекс по `member_user_ids`).
- **`games`**:
  - `club_id: ObjectId | null` (индекс `(club_id, status, start_at)`),
  - `created_by: ObjectId` (`user_id`, индекс `(created_by, status)`),
  - `co_organizers: list[ObjectId]` (индекс `(co_organizers, status)`),
  - `messages: [{chat_id, message_id, chat_title, venue_message_id}]` — групповые карточки,
  - `dm_messages: [{user_id: ObjectId, telegram_id: int, message_id: int, venue_message_id: int | null}]` — личные интерактивные карточки участникам клуба в ЛС бота,
  - остальные поля игры (`title`, `start_at`, `location`, `max_players`, `hourly_rate`, `price`, `total_cost`, `duration_minutes`, `status`, `friends_*`, `invite_token`, `is_public`, `last_position`, `first_position`) сохраняются.
- **`participants`**:
  - `game_id: ObjectId`,
  - `type: "player" | "friend"`,
  - `user_id: ObjectId | null` (у `"player"` всегда `ObjectId`, у `"friend"` — `null`),
  - `added_by_user_id: ObjectId | null` (для `"friend"` — `ObjectId` пригласившего игрока),
  - `display_name: str`, `status`, `position`,
  - **Индексы**:
    - `(game_id, user_id)` unique с `partialFilterExpression: {"type": "player", "user_id": {"$type": "objectId"}}`,
    - `(game_id, position)`,
    - `(game_id, added_by_user_id, type)`,
    - `(user_id, type, status)`.
- **`payments`**:
  - `(game_id, participant_id)` unique,
  - поля аудита `updated_by_user_id: ObjectId | null` вместо `telegram_id`.

---

## 4. Гибридная авторизация и связывание аккаунтов

### 4.1. Единый JWT и `get_current_user`
- Токен подписывается HS256 (`JWT_SECRET`, срок жизни 30 дней) и содержит:
  ```json
  {
    "sub": "<user_id_hex>",
    "is_super_admin": false,
    "exp": 1799999999
  }
  ```
- `get_current_user` декодирует JWT, валидирует `ObjectId(sub)`, загружает актуальный документ из `users` (проверяя `is_active == True`) и вычисляет `is_super_admin` (либо флаг в документе, либо `user.telegram_id in settings.admin_ids`).
- Любой хендлер Telegram-бота при входящем сообщении/коллбэке вызывает `user_repo.upsert_from_telegram(tg_user, ...)` и дальше оперирует только `user["_id"]` (`user_id`).

### 4.2. Email + пароль (с подтверждением почты и сбросом пароля)
- Хэширование паролей: `pwdlib[argon2]`, минимальная длина пароля — 8 символов.
- **Регистрация (`POST /auth/register`)**:
  - Проверяет уникальность `email` (lowercase) → создаёт `users` (`email_verified=False`), генерирует токен `email_verify` (TTL 24 часа), отправляет письмо со ссылкой `${WEBAPP_URL}/verify-email?token=<raw_token>` и сразу возвращает JWT (пользователь попадает в кабинет и видит баннер подтверждения).
  - **Ограничение до подтверждения почты**: пользователь с `email != null && email_verified == false` (если у него также не привязан Telegram/Google) не может создавать клубы и публичные игры (`403 Forbidden`, `EMAIL_NOT_VERIFIED`).
- **Подтверждение (`POST /auth/verify-email`)** и **повторная отправка (`POST /auth/resend-verification`, rate-limit 1 раз в 60 сек)**.
- **Вход (`POST /auth/login`)**: проверка email + password_hash → выдача JWT.
- **Сброс пароля**:
  - `POST /auth/forgot-password` — всегда возвращает `200 OK` (чтобы не раскрывать существование email); если аккаунт существует, создаёт `password_reset` токен (TTL 1 час) и шлёт ссылку `${WEBAPP_URL}/reset-password?token=<raw_token>`.
  - `POST /auth/reset-password` — проверяет токен, обновляет `password_hash`, помечает токен использованным.
- **SMTP-сервис (`app/services/email.py`)**:
  - Работает через асинхронный SMTP (`aiosmtplib`) по `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`.
  - Если `SMTP_HOST` не задан и включён `ALLOW_INSECURE_DEFAULTS=true` (локальная разработка), ссылка печатается в лог сервера вместо падения.

### 4.3. Google OAuth
- Фронтенд использует Google Identity Services (кнопка «Войти через Google» с `VITE_GOOGLE_CLIENT_ID`) и передаёт `id_token` на `POST /auth/google`.
- Бэкенд верифицирует `id_token` через `google-auth` (`id_token.verify_oauth2_token`) с проверкой `aud == settings.google_client_id` и `email_verified == True`.
- Поиск пользователя:
  1. По `google_id` (`sub` из Google).
  2. Иначе по `email` (если у найденного пользователя `email_verified == True`, автоматически привязываем `google_id`; если `email_verified == False`, возвращаем `409` с предложением войти по паролю и привязать Google в профиле — защита от account takeover).
  3. Иначе создаём нового пользователя с `email_verified = True`, `google_id`, `display_name`, `avatar_url`.

### 4.4. Telegram (Mini App + Login Widget)
- `POST /auth/tma` и `POST /auth/widget` используют существующую HMAC-валидацию (`validate_init_data` / `validate_widget_data`), делают `upsert_from_telegram` и возвращают единый JWT с `sub = str(user["_id"])`.

### 4.5. Связывание аккаунтов (Web ↔ Telegram / Email / Google)
- **Привязать Telegram из веба**:
  - `POST /auth/link/telegram-token` создаёт `auth_tokens` (`type="telegram_link"`, TTL 15 минут) и возвращает `{ "deep_link": "https://t.me/<bot_username>?start=link_<raw_token>", "expires_in": 900 }`.
  - Пользователь открывает ссылку и жмёт `Start` в боте → хендлер `/start link_<token>` проверяет токен:
    - Если `tg_user.id` уже привязан к другому `user_id` → бот отвечает понятным сообщением о конфликте.
    - Иначе бот привязывает `telegram_id`, `telegram_username`, ставит `bot_started = True`, помечает токен использованным и подтверждает привязку в ЛС.
  - Также доступна привязка через Telegram Login Widget (`POST /auth/link/telegram-widget`) для тех, кто на десктопе.
- **Привязать Email+пароль (`POST /auth/link/email`)**: для Telegram/Google-пользователя, у которого ещё нет email/пароля (отправляет письмо верификации).
- **Привязать Google (`POST /auth/link/google`)**: проверяет `id_token`, проверяет отсутствие конфликта `google_id`, привязывает к текущему `user_id`.
- **Отвязка канала**: запрещено отвязывать единственный способ входа (должен остаться минимум один из `password_hash`, `google_id`, `telegram_id`).

### 4.6. Новые переменные окружения (`.env`)
- `CORS_ORIGINS` (опционально, через запятую, например `https://football.idev.wtf`)
- `GOOGLE_CLIENT_ID` (бэкенд) / `VITE_GOOGLE_CLIENT_ID` (фронтенд)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`
- `VITE_API_BASE_URL` (фронтенд, например `https://api.football.idev.wtf`)

---

## 5. Клубы, мульти-роли, Telegram-чаты и права доступа

### 5.1. Создание клуба и роли
- Создать клуб может любой авторизованный пользователь (с подтверждённым аккаунтом). Создатель автоматически получает `club_memberships` со статусом `active` и ролями `["owner", "player"]`.
- `slug` генерируется из названия (транслитерация + очистка + суффикс при коллизии) и может редактироваться владельцем.

### 5.2. Матрица прав внутри клуба
У одного участника может быть любое подмножество ролей `["owner", "manager", "coach", "player"]`.

| Действие | `owner` | `manager` | `coach` | `player` |
|---|:---:|:---:|:---:|:---:|
| Просмотр закрытых игр и состава клуба | ✅ | ✅ | ✅ | ✅ |
| Просмотр профилей одноклубников | ✅ | ✅ | ✅ | ✅ |
| Запись на игры клуба | ✅ | ✅ | ✅ | ✅ |
| Создание и ведение игр клуба | ✅ | ✅ | ❌ | ❌ |
| Заявки на вступление (approve / reject) | ✅ | ✅ | ❌ | ❌ |
| Создание/отзыв инвайтов (`player`, `coach`) | ✅ | ✅ | ❌ | ❌ |
| Создание инвайтов с ролью `manager` | ✅ | ❌ | ❌ | ❌ |
| Назначение ролей `player` / `coach` | ✅ | ✅ | ❌ | ❌ |
| Назначение/снятие роли `manager` / `owner` | ✅ | ❌ | ❌ | ❌ |
| Исключение участника (`player`/`coach`) | ✅ | ✅ | ❌ | ❌ |
| Исключение `manager` / настройки клуба / архивация | ✅ | ❌ | ❌ | ❌ |
| Привязка и отвязка Telegram-чатов клуба | ✅ | ✅* | ❌ | ❌ |

*\*`manager` или `owner` может привязать только те Telegram-чаты, где бот активен и сам пользователь состоит в чате (или является суперадмином).*

**Защита последнего владельца:** операция снятия роли `owner`, выхода из клуба или удаления участника отклоняется (`400 Bad Request`), если после неё в клубе останется `0` активных пользователей с ролью `owner`.

### 5.3. Видимость и вступление в клуб
- `public`: отображается в `GET /clubs` и доступен по `/clubs/:slug`. Любой авторизованный пользователь может отправить `POST /clubs/{club_id}/join-request` (создаёт `membership` со статусом `pending`), после чего `owner`/`manager` одобряет или отклоняет заявку. Вход по инвайт-ссылке работает сразу без одобрения (`status = "active"`).
- `private`: не виден в общем каталоге, `GET /clubs/{slug}` для не-участников возвращает `404`. Вступление — только по активной инвайт-ссылке (`/invite/:token`) или ручному добавлению.

### 5.4. Привязка Telegram-чатов (`1 чат → макс. 1 клуб`, `1 клуб → N чатов`)
- `POST /clubs/{club_id}/chats` принимает `{ "chat_id": -100... }`:
  - Проверяет, что чат существует в `chats` и активен.
  - Если `chat.club_id` уже установлен на другой клуб → `409 Conflict` (`Chat is already linked to another club`).
  - Иначе устанавливает `chats.club_id = club_id`.
- `DELETE /clubs/{club_id}/chats/{chat_id}` сбрасывает `chats.club_id = null`.
- При создании игры в Telegram-чате с привязанным `club_id` игра автоматически наследует `club_id`. При создании игры в вебе внутри клуба игра получает `club_id` и может публиковаться во все (или выбранные) привязанные Telegram-чаты клуба.

---

## 6. Приватность профилей (`Игрок N`)

Единый сервис `app/services/privacy.py` контролирует доступ к персональным данным пользователей во **всех** API-роутерах (профили, списки участников игр, лидеры/организаторы).

### Правило видимости `can_view_user_profile(viewer, target_user_id, shared_club_ids)`
Реальные данные пользователя (`display_name`, `first_name`, `last_name`, `avatar_url`, `city`, `bio`, `player_profile`, `coach_profile`, `user_id`) раскрываются **только если**:
1. `viewer` авторизован (`viewer is not None`), **И** выполняется хотя бы одно из:
   - `viewer["_id"] == target_user_id` (сам пользователь),
   - `viewer["is_super_admin"] == True`,
   - существует хотя бы один `club_id`, в котором и `viewer`, и `target_user_id` имеют `club_memberships.status == "active"`.

### Поведение при отсутствии доступа (маскирование)
- **На странице профиля (`GET /users/{user_id}`)**:
  - Для гостя → `401 Unauthorized`.
  - Для авторизованного без общего клуба → `403 Forbidden` (`Profile is visible only to club mates`).
- **В списках участников открытых/чужих игр (`GET /games`, `GET /games/{game_id}`)**:
  - Для каждого скрытого игрока (и его друзей, если пригласивший скрыт) бэкенд подставляет детерминированную маску по позиции в списке:
    ```json
    {
      "id": "<participant_id>",
      "type": "player",
      "user_id": null,
      "display_name": "Игрок 1",
      "is_masked": true,
      "primary_position": null,
      "secondary_positions": [],
      "avatar_url": null,
      "status": "confirmed",
      "position": 1
    }
    ```
  - Друг скрытого игрока маскируется тем же правилом — как `"Игрок N"` (следующий порядковый номер в списке, `added_by_user_id: null`, `is_masked: true`), без раскрытия имени друга и связи с пригласившим.
  - Ни в одном публичном или межклубном ответе никогда не возвращаются `email`, `telegram_id`, `telegram_username`, `password_hash`, `google_id`.
- **В Telegram-группах**: групповая карточка игры рендерится с реальными именами участников (все участники Telegram-группы и так видят профили друг друга в чате).

---

## 7. Карточки игр и уведомления в ЛС бота (DM Delivery)

### 7.1. Условие доставки в ЛС
Пользователь получает клубные карточки и уведомления в личные сообщения бота, если одновременно выполнены условия:
- `user.telegram_id is not None`,
- `user.bot_started == True` (устанавливается при `/start` в боте или при диплинк-привязке),
- `user.notify_dm_games == True` (переключается в настройках профиля).

### 7.2. Интерактивные карточки игр клуба в ЛС
- При публикации игры клуба (созданной в вебе или в группе) фоновая задача находит всех активных участников клуба (`club_memberships.status == "active"`), подходящих под условие п. 7.1, — **независимо от того, состоят ли они в Telegram-группах клуба**.
- Каждому отправляется стандартная интерактивная карточка игры (с кнопками `✅ Иду`, `❌ Не иду`, `➕ Друг`, оплата и ссылкой «Открыть на сайте / в Mini App»), а запись `{user_id, telegram_id, message_id, venue_message_id}` сохраняется в `game.dm_messages`.
- **Живая синхронизация**: при любом изменении игры (состав, дата, цена, старт оплаты, отмена) `update_game_message()` обновляет сначала групповые `messages`, а затем в фоне — `dm_messages` с ограничением параллелизма (семафор + пауза ~50 мс между сообщениями, не более ~20 msg/sec).
- **Обработка ошибок Telegram**:
  - `TelegramRetryAfter` → сон на `e.retry_after` секунд и одна повторная попытка.
  - `TelegramForbiddenError` (бот заблокирован пользователем) → выставляем `users.bot_started = False` и удаляем запись из `game.dm_messages`, чтобы не повторять безуспешные попытки.
  - `TelegramBadRequest` («message is not modified») → тихо игнорируется; («message to edit not found») → запись удаляется из `game.dm_messages`.

### 7.3. Личные текстовые уведомления в ЛС
Отдельный сервис `app/services/dm_notifications.py` отправляет короткие уведомления в ЛС (если `bot_started == True`):
- Заявка на вступление в клуб одобрена / отклонена.
- Тебе выдана новая роль в клубе (например, `manager` или `coach`).
- Автоматический перевод из резерва в основной состав игры.
- Начат сбор оплаты за матч (с суммой и реквизитами, если игрок в основе).
- Изменение времени/площадки или отмена игры клуба.

### 7.4. Перевод Telegram-бота на `user_id`
- `app/bot/handlers.py`: в начале каждого хендлера резолвится `db_user = await user_repo.upsert_from_telegram(tg_user)` (в `/start` дополнительно выставляется `bot_started = True` и обрабатывается payload `link_<token>`).
- `app/repositories/participants.py`, `games.py`, `payments.py`, `chats.py`, `app/services/permissions.py`, `game_access.py`, `chat_access.py`: все сигнатуры и запросы переходят на `user_id: ObjectId` (включая `PENDING_FRIEND_INPUTS` и `PENDING_PRIVATE_ACTIONS`, где ключ по-прежнему `tg_user.id` на уровне Telegram-сессии, а доменные операции идут через `user_id`).
- Ограничение Telegram `callback_data` ≤ 64 байт сохраняется (`ObjectId` = 24 ASCII-символа, все существующие короткие префиксы `pf:<participant_id>:p` и т.д. укладываются с запасом).

---

## 8. Контракты Backend API (без префикса `/api/`)

### Health
- `GET /health` — проверка MongoDB и polling бота (`200 ok` / `503 degraded`).

### Auth (`/auth`)
- `POST /auth/register` — регистрация по email + паролю + имени; отправляет письмо верификации; возвращает `{access_token, user}`.
- `POST /auth/login` — вход по email + паролю; возвращает `{access_token, user}`.
- `POST /auth/verify-email` — подтверждение почты по токену `{token}`.
- `POST /auth/resend-verification` — повторная отправка письма подтверждения (авторизованный).
- `POST /auth/forgot-password` — запрос письма сброса пароля `{email}`.
- `POST /auth/reset-password` — установка нового пароля `{token, new_password}`.
- `POST /auth/google` — вход/регистрация через Google `{id_token}`.
- `POST /auth/tma` — вход через Telegram Mini App `{init_data}`.
- `POST /auth/widget` — вход через Telegram Login Widget.
- `POST /auth/link/telegram-token` — генерация диплинка для привязки Telegram к текущему веб-аккаунту.
- `POST /auth/link/telegram-widget` — привязка Telegram через виджет.
- `POST /auth/link/email` — добавление email + пароля к текущему аккаунту.
- `POST /auth/link/google` — привязка Google к текущему аккаунту.
- `DELETE /auth/link/{provider}` — отвязка провайдера (`telegram` | `google`), если остаётся другой способ входа.
- `GET /auth/me` — полный профиль текущего пользователя + флаги привязанных провайдеров.
- `GET /auth/config` — публичная конфигурация (`bot_username`, `webapp_url`, `google_client_id`, включённые способы входа).

### Users (`/users`)
- `GET /users/me/profile` / `PATCH /users/me/profile` — чтение и редактирование `display_name`, `city`, `bio`, `avatar_url`, `player_profile` (`primary_position`, `secondary_positions`, `preferred_foot`), `coach_profile`, `notify_dm_games`, `default_payment_details`, `default_location`.
- `GET /users/{user_id}` — профиль одноклубника (строго через `privacy.py`: `401` гостю, `403` без общего клуба; возвращает профиль + список общих клубов и ролей в них).

### Clubs (`/clubs`)
- `GET /clubs` — каталог публичных клубов (поиск по `q`, `city`, пагинация `limit`/`offset`).
- `GET /clubs/my` — список клубов текущего пользователя с его ролями и статусом (`active` / `pending`).
- `POST /clubs` — создание клуба (требует подтверждённый аккаунт).
- `GET /clubs/{club_id_or_slug}` — детали клуба (для `private` — только участникам; ростер и настройки — только активным участникам).
- `PATCH /clubs/{club_id}` — редактирование настроек клуба (`owner`).
- `DELETE /clubs/{club_id}` — архивация (`is_active = false`, `owner`).
- `POST /clubs/{club_id}/join-request` — подать заявку в публичный клуб.
- `GET /clubs/{club_id}/requests` — список `pending` заявок (`owner` / `manager`).
- `POST /clubs/{club_id}/requests/{membership_id}/approve` — одобрить заявку (`owner` / `manager`, шлёт DM-уведомление).
- `POST /clubs/{club_id}/requests/{membership_id}/reject` — отклонить заявку (`owner` / `manager`, шлёт DM-уведомление).
- `GET /clubs/{club_id}/members` — список активных участников клуба с ролями и амплуа (только активным членам клуба).
- `PATCH /clubs/{club_id}/members/{user_id}` — изменить роли участника (с проверкой матрицы прав и защитой последнего `owner`).
- `DELETE /clubs/{club_id}/members/{user_id}` — исключить участника или выйти самому (`user_id == me`, с защитой последнего `owner`).
- `POST /clubs/{club_id}/invites` — создать инвайт-ссылку (`default_roles`, `max_uses`, `expires_at`).
- `GET /clubs/{club_id}/invites` / `DELETE /clubs/{club_id}/invites/{invite_id}` — список и отзыв инвайтов.
- `GET /clubs/invites/{token}` — публичное превью инвайта (название, лого, город, выдаваемые роли — без раскрытия участников).
- `POST /clubs/invites/{token}/accept` — принять инвайт и стать `active` участником клуба.
- `GET /clubs/{club_id}/chats` — список привязанных Telegram-чатов клуба + доступных пользователю непривязанных чатов.
- `POST /clubs/{club_id}/chats` — привязать Telegram-чат (`1 chat → max 1 club`, `409` при конфликте).
- `DELETE /clubs/{club_id}/chats/{chat_id}` — отвязать Telegram-чат.

### Games & Admin (`/games`, `/admin`)
- Существующие маршруты игр (`GET /games/public`, `GET /games/my`, `GET /games/{game_id}`, `POST /games`, `POST /games/{game_id}/join`, `decline`, `friends`, `payments`, управление игрой и соорганизаторами) переводятся на `user_id` и получают:
  - опциональный `club_id` при создании и фильтрацию `GET /games/my?club_id=...`,
  - права на создание/управление играми клуба для `owner` и `manager` клуба,
  - автоматическое маскирование участников через `privacy.py` (`Игрок N`) для зрителей без общего клуба,
  - триггер фоновой рассылки DM-карточек участникам клуба при публикации игры.

---

## 9. Архитектура Frontend (Веб-сайт, Личный кабинет и TMA)

### Стек и маршрутизация
- Остаёмся на React 18 + TypeScript + Vite + Tailwind CSS; добавляем `react-router-dom`.
- `frontend/src/api/client.ts` обновляет все вызовы на пути без `/api/` (используя `VITE_API_BASE_URL`).

### Карта маршрутов
| Путь | Доступ | Назначение |
|---|---|---|
| `/` | Публичный | Главная: открытые игры (с маскированием `Игрок N`), переход к публичным клубам и входу |
| `/clubs` | Публичный | Каталог публичных клубов (поиск по названию/городу) |
| `/clubs/:slug` | Публичный | Карточка публичного клуба + кнопка «Подать заявку» |
| `/login`, `/register` | Публичный | Вход/регистрация (Email+пароль, Google Sign-In, Telegram Login Widget) |
| `/verify-email`, `/reset-password` | Публичный | Подтверждение email и сброс пароля по токену из URL |
| `/invite/:token` | Публичный → Авториз. | Превью приглашения в клуб; если гость — сохраняет redirect, после входа автоматически вызывает `accept` |
| `/cabinet` | Авторизованный | Дашборд: ближайшие игры моих клубов, карточки моих клубов, промпт заполнения амплуа / привязки Telegram |
| `/cabinet/clubs` | Авторизованный | Мои клубы (с ролями) + модалка «Создать клуб» |
| `/cabinet/clubs/:clubId` | Участник клуба | Кабинет клуба с вкладками: **Игры**, **Состав и роли** (с бейджами амплуа `Вратарь / Защита`), **Управление** (`owner`/`manager`: заявки, инвайты, Telegram-чаты, настройки) |
| `/cabinet/games`, `/cabinet/games/:gameId` | Авторизованный | Мои игры и детальная карточка игры (переиспользование `RosterList`, `FriendsModal`, `PaymentBox`, `AdminControls`, `CreateGameModal` с выбором клуба) |
| `/cabinet/players/:userId` | Одноклубник | Профиль игрока/тренера (амплуа, рабочая нога, город, био, общие клубы) |
| `/cabinet/profile` | Авторизованный | Редактирование своего профиля, амплуа, блока тренера, способов входа (Email / Google / кнопка диплинка «Подключить Telegram») и тумблер DM-уведомлений |

### Адаптивность и Telegram Mini App (TMA)
- Десктоп: левый сайдбар кабинета + верхний хедер.
- Мобильный веб и TMA: компактный хедер + нижняя навигация (`Обзор`, `Клубы`, `Игры`, `Профиль`).
- В режиме TMA (`isTma === true`): автологин через `POST /auth/tma`, автоматический редирект на `/cabinet` (или на `/cabinet/games/:id` по `start_param`), скрытие ненужных экранов веб-входа.

---

## 10. Граничные случаи, безопасность и стратегия тестирования

### Ключевые проверки безопасности и инварианты
- Пароли никогда не логируются и не возвращаются API; одноразовые токены в `auth_tokens` хранятся строго в виде SHA-256 хэша.
- Проверка `privacy.py` применяется на уровне сериализации каждого ответа с игроками — невозможно случайно вернуть реальные данные пользователя в публичном роуте.
- Бизнес-инварианты защищены в сервисном/репозиторном слое:
  - минимум один `owner` в активном клубе,
  - минимум один способ входа у активного пользователя,
  - `1 Telegram-чат → максимум 1 клуб` (`409 Conflict`),
  - уникальность `email`, `google_id`, `telegram_id` (`409 Conflict`).
- Рассылка `dm_messages` выполняется асинхронно в фоне (через общий трекер фоновых задач с корректным `drain_background_tasks` при остановке сервера) и не блокирует HTTP-ответы.

### План тестирования
1. **Backend (`pytest`)**:
   - **Auth**: регистрация, верификация email, запрет создания клуба до верификации, login, forgot/reset password, Google OAuth (новый пользователь, привязка к verified email, `409` на unverified email), TMA/Widget, диплинк-привязка Telegram + конфликт `409`, запрет отвязки последнего провайдера.
   - **Clubs & Roles**: создание клуба, матрица прав `owner/manager/coach/player`, защита последнего `owner`, public join-request approve/reject, private club `404` для чужих, инвайты (лимит использований, срок действия, кастомные роли `coach`/`manager`), привязка нескольких чатов к одному клубу и `409` при попытке привязать занятый чат.
   - **Privacy**: матрица видимости на `GET /games/public`, `GET /games/{id}`, `GET /users/{id}` для гостя, пользователя без общего клуба (`Игрок N`, `user_id: null`), одноклубника, самого себя и суперадмина.
   - **Games & Bot on `user_id`**: совместная запись web-only и Telegram-пользователя в одну игру, резерв и автопродвижение, друзья, оплаты, рассылка и живое обновление `dm_messages` участнику клуба вне группы, обработка `TelegramForbiddenError` → `bot_started = False`.
2. **Frontend**:
   - Типизация и продакшен-сборка `npm --prefix frontend run build` (`tsc && vite build`).
   - Проверка API-клиента на работу без `/api/` с `VITE_API_BASE_URL`.
   - Ручная/браузерная проверка сквозных сценариев: публичное расписание с `Игрок N` → регистрация → создание клуба → генерация инвайта → вступление вторым аккаунтом → просмотр профиля одноклубника и его амплуа → запись на игру клуба.
