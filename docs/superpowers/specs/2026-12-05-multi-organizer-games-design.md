# Спецификация: Многоорганизаторские игры, гибридная публикация (Inline + группы без админки) и приватность

**Дата:** 2026-12-05  
**Статус:** На ревью  
**Стек:** Python 3.12, aiogram 3.13, FastAPI, MongoDB (PyMongo Async), React + TypeScript (Telegram Mini App)

---

## 1. Цель, сценарий и критерии успеха

### Цель
Открыть создание и управление футбольными играми для **любого пользователя** бота и Mini App: кто создал игру, тот является её владельцем и полностью ею управляет (состав, дата/цена/локация, друзья, старт/финиш, сбор оплат, публикация).

### Сценарий использования
Бот используется **разными независимыми компаниями** (мультитенантный режим без тяжёлой сущности «клубов»):
- Организаторы одной компании не видят чужие группы и не могут публиковать туда игры.
- Приватные игры одной компании не попадают в общую публичную афишу, если организатор сам не включил режим **«Открытый сбор»**.
- Расшарить игру можно **вообще без добавления бота в группу** (через Telegram Inline Mode — «Поделиться в чат»), а при желании добавить бота в свою группу **обычным участником (без прав администратора)** для расширенных возможностей (уведомления об активности, медиа-отчёты).

### Критерии успеха
1. Любой пользователь может создать игру через Telegram-бот (`/new_game`) или Mini App (форма «➕ Создать игру»).
2. Игрой управляет её владелец (`created_by`), назначенные со-организаторы (`co_organizers`) и глобальные супер-админы (`ADMIN_TELEGRAM_IDS`); посторонний пользователь получает отказ (`403` в API / alert в боте).
3. Владелец (и супер-админ) может добавлять/удалять со-организаторов и передавать владение игрой другому участнику.
4. Игру можно отправить в любую группу без добавления бота (Inline Mode), и её карточка синхронно обновляется при любых изменениях из Telegram или Mini App.
5. В группах, куда бот добавлен как обычный участник (без прав админа), работают публикация, обновление карточки, activity-уведомления и медиа-отчёты; чужие группы пользователю недоступны.
6. Игры по умолчанию приватные (видны организаторам, участникам и по прямой ссылке), с переключателем «Открытый сбор» для показа в общей афише.
7. Карта для оплаты и локация по умолчанию сохраняются персонально за каждым организатором и не перезаписывают чужие настройки.

---

## 2. Модель данных (MongoDB)

Все изменения обратно совместимы со старыми документами в БД.

### 2.1. Коллекция `games`
Новые поля (с безопасными дефолтами при чтении старых документов):

| Поле | Тип | Дефолт | Назначение |
| :--- | :--- | :--- | :--- |
| `created_by` | `int` | *(уже существует)* | Telegram ID владельца игры (может меняться при передаче владения) |
| `co_organizers` | `list[int]` | `[]` | Telegram ID со-организаторов игры (до 5 человек) |
| `is_public` | `bool` | `False` | `True` — игра отображается в общей афише (`scope=public`) |
| `inline_messages` | `list[dict]` | `[]` | Отправленные inline-карточки: `{"inline_message_id": str, "shared_by": int, "added_at": datetime}` |

**Новые индексы (`app/db/mongo.py`):**
- `games`: `[("created_by", 1), ("status", 1)]`
- `games`: `[("co_organizers", 1), ("status", 1)]`
- `games`: `[("is_public", 1), ("status", 1), ("start_at", -1)]`
- `games`: `"inline_messages.inline_message_id"`

### 2.2. Коллекция `users`
Персональные настройки организатора:
- `default_payment_details`: `{"card_number": str, "recipient": str}` — сохраняется при запуске сбора оплат этим пользователем.
- `default_location`: `{"title": str, "address": str, "latitude": float, "longitude": float}` — сохраняется при обновлении локации игры этим пользователем.

**Правила fallback:**
- Для **локации**: `user.default_location` → fallback на глобальную `db.settings["default_location"]`.
- Для **реквизитов карты**: `user.default_payment_details` → для обычных пользователей **без fallback** на глобальную карту (чтобы чужая карта никогда не подставилась в чужой матч); для супер-админов (`ADMIN_TELEGRAM_IDS`) сохраняется fallback на `db.settings["default_payment_details"]` / `Settings.card_number`.
- Обычные пользователи больше **никогда не перезаписывают** глобальные документы в `db.settings`.

### 2.3. Коллекция `chats`
Изоляция групповых чатов, куда добавлен бот:
- `added_by: int | None` — Telegram ID пользователя, добавившего бота в группу (обновляется в `my_chat_member`).
- `member_ids: list[int]` — кэш Telegram ID пользователей, взаимодействовавших с ботом в этой группе (добавляется через `$addToSet` при `my_chat_member`, `/new_game` в группе, нажатии кнопок на карточке в группе и групповых командах).
- **Новый индекс:** `chats`: `"member_ids"`.

### 2.4. Конфигурация (`app/config/settings.py`)
- `max_active_games_per_user: int = 5` — максимум одновременно активных игр (`status in ACTIVE_STATUSES`) для обычного пользователя (для супер-админов ограничение не действует).
- `max_co_organizers_per_game: int = 5` — максимум со-организаторов на одну игру.

---

## 3. Авторизация и изоляция чатов

### 3.1. Единый модуль прав `app/services/permissions.py`
Один источник правды для Telegram-бота и FastAPI:

- `is_super_admin(user_id: int) -> bool`: `user_id in get_settings().admin_ids`.
- `is_game_owner(user_id: int, game: dict) -> bool`: `game.get("created_by") == user_id`.
- `is_co_organizer(user_id: int, game: dict) -> bool`: `user_id in (game.get("co_organizers") or [])`.
- `can_manage_game(user_id: int, game: dict) -> bool`: `is_game_owner` OR `is_co_organizer` OR `is_super_admin`.
- `can_manage_organizers(user_id: int, game: dict) -> bool`: `is_game_owner` OR `is_super_admin`.
- `get_game_manager_ids(game: dict) -> list[int]`: уникальный упорядоченный список `[created_by, *co_organizers]` (используется для уведомлений «Все оплатили»).

### 3.2. Права на действия

| Действие | Игрок | Со-организатор | Владелец (`created_by`) | Супер-админ |
| :--- | :---: | :---: | :---: | :---: |
| Создать игру (до лимита 5 активных) | ✅ | ✅ | ✅ | ✅ (без лимита) |
| Просмотр/запись по прямой ссылке или карточке | ✅ | ✅ | ✅ | ✅ |
| Редактировать игру, друзей, статус, состав, оплаты | ❌ | ✅ | ✅ | ✅ |
| Переключать `is_public` («Открытый сбор») | ❌ | ✅ | ✅ | ✅ |
| Публиковать в свои группы / Inline-шаринг | Inline* | ✅ | ✅ | ✅ |
| Добавлять / удалять со-организаторов | ❌ | ❌ | ✅ | ✅ |
| Передать владение игрой | ❌ | ❌ | ✅ | ✅ |

*\*Любой записанный участник или любой пользователь (если игра публичная) может переслать карточку через Inline по `game_<id>`, чтобы позвать друзей; но управлять игрой по кнопке `⚙️ Управление` могут только организаторы.*

### 3.3. Сервис изоляции групп (`app/services/chat_access.py`)
Определяет, какие групповые чаты с добавленным ботом доступны конкретному пользователю:

1. **Список доступных чатов (`list_accessible_chats(bot, db, user_id)`):**
   - Для супер-админа возвращает все активные чаты (`is_active: True`).
   - Для обычного пользователя выбирает активные чаты из `db.chats`, где `added_by == user_id` или `user_id in member_ids`.
   - Для каждого чата-кандидата вызывает `bot.get_chat_member(chat_id, user_id)`:
     - Допускаются статусы: `creator`, `administrator`, `member` (или `restricted` при `is_member == True`).
     - Если статус `left` / `kicked` или `user not found` — удаляет `user_id` из `chats.member_ids` и исключает чат из результата.
     - Если бот удалён из группы (`TelegramForbiddenError` или `chat not found`) — помечает чат `is_active = False` в `db.chats` и исключает из результата.
2. **Проверка перед публикацией (`verify_user_can_publish_to_chat(bot, db, user_id, chat_id)`):**
   - Супер-админ допускается к любому активному чату.
   - Для обычного пользователя обязательно проверяет, что чат активен и `bot.get_chat_member(chat_id, user_id)` подтверждает членство. При отказе API возвращает `403 Forbidden`, а бот показывает alert «Нет доступа к этой группе».

---

## 4. Telegram-бот и гибридная публикация

### 4.1. Создание игр и команды
- **`/new_game`** открывается всем пользователям (в ЛС и группах).
  - Если не супер-админ и `count_active_by_owner(user_id) >= max_active_games_per_user`, бот отвечает понятным сообщением о лимите активных игр.
  - В `UserRepository.upsert_from_telegram()` роль `is_admin` сохраняется корректно (`is_super_admin(user_id)`), без ошибочного присвоения `is_admin=True` обычным создателям.
  - В группе: бот не требует прав администратора. Попытка удалить исходную команду `/new_game` через `delete_message_safely()` молча игнорирует отсутствие прав; `from_user.id` записывается в `chats.member_ids`.
  - В ЛС: бот отправляет карточку матча + сразу меню публикации и управления (кнопка «📤 Поделиться в чат», список «Моих групп» если есть, кнопка «⚙️ Меню игры»).
- **Новая команда `/my_games` (в ЛС):** выводит список активных игр, где пользователь владелец или со-организатор (до 15 шт), с кнопками открытия меню управления (`admin:<game_id>:settings`) и быстрой подсказкой по созданию новой игры.
- **`/start`:** обновляется приветственный текст — объясняет, что любой может создать матч через `/new_game` или Mini App, а также показывает `/my_games`.
- **Обработчик `my_chat_member`:** при добавлении бота в группу фиксирует `added_by = event.from_user.id` и добавляет его в `member_ids`. При удалении бота из группы ставит `is_active = False`.
- **Групповые команды управления** (`/game_settings`, `/open_friends`, `/close_friends`, `/close_registration`, `/open_registration`, `/cancel_game`, `/edit_date`, `/edit_price`, `/edit_teams`, `/edit_players`, `/payments`, `/finish_game`):
  - Проверка прав заменяется с `is_admin(user_id)` на `can_manage_game(user_id, game)`.
  - Поиск активной игры в чате (`get_manageable_for_chat_by_user(chat_id, user_id)`): ищет последнюю активную игру в этом чате, которой может управлять `user_id` (для супер-админа — последнюю активную игру в чате). Это исключает конфликты, если два разных организатора ведут разные матчи в одной группе.

### 4.2. Inline Mode («Поделиться в чат» без добавления бота)
- **Кнопка публикации:** в `admin_game_keyboard` и `broadcast_groups_keyboard` добавляется кнопка **«📤 Поделиться в чат»** с `SwitchInlineQueryChosenChat(query=f"game_{game_id}", allow_user_chats=True, allow_group_chats=True)`.
- **Обработчик `@router.inline_query()`:**
  - Запрос `game_<game_id>`: валидирует `ObjectId`, проверяет существование игры и право делиться (`can_manage_game`, участник игры или `is_public == True`), возвращает один `InlineQueryResultArticle` с текстом `format_game_message(game, participants, payments)` (`parse_mode="HTML"`, `link_preview_options`) и обязательной клавиатурой `game_keyboard(...)`.
  - Пустой запрос (или произвольный текст поиска по названию): возвращает до 10 активных игр, которыми управляет пользователь (`list_active_by_manager(user_id)`), отсортированных по `start_at`.
  - `cache_time=0, is_personal=True`, чтобы состав и список игр всегда были свежими и не кэшировались между пользователями.
- **Обработчик `@router.chosen_inline_result()`:**
  - Из `result_id` (`game_<game_id>`) и `chosen.inline_message_id` сохраняет запись в `games.inline_messages` (идемпотентно, без дублей по `inline_message_id`).
- **Страховка (lazy capture):** в обработчиках `game:`, `pay:`, `admin:`, если `callback.inline_message_id` не `None`, бот идемпотентно вызывает `game_repo.add_inline_message(game_id, callback.inline_message_id, shared_by=callback.from_user.id)`.

### 4.3. Единое обновление карточек (`update_game_message`)
- Групповые карточки (`messages`) обновляются без изменений (включая медиа-отчёты и activity-уведомления).
- Все записи `inline_messages` обновляются параллельно через `bot.edit_message_text(inline_message_id=..., text=..., reply_markup=..., parse_mode="HTML", link_preview_options=...)`:
  - Ошибка `"message is not modified"` игнорируется.
  - Ошибки удалённого/невалидного сообщения (`MESSAGE_ID_INVALID`, `inline message not found`, `message to edit not found`) приводят к удалению битого `inline_message_id` из `games.inline_messages`.
  - Ограничения Telegram учтены: медиа-альбомы после матча и activity-уведомления в inline-чаты не отправляются; на inline-карточке обновляется текстовый итог (включая `finish_note`) и статусы оплат.

### 4.4. Кнопки на карточке, со-организаторы и передача владения в боте
- **`game_keyboard`:** на всех активных карточках (все статусы, кроме `cancelled` и `closed`, включая `registration_closed`, `game_started`, `finished` и `payment_collection`) внизу добавляется кнопка **«⚙️ Управление»** (`admin:<game_id>:settings`). Это позволяет организатору управлять inline-карточкой на каждом этапе жизненного цикла игры (в том числе завершить матч и запустить сбор оплат).
  - При нажатии организатором (с групповой или inline-карточки, где `callback.message is None`) бот шлёт меню управления в ЛС; если пользователь ещё не нажимал `/start` в ЛС, ставит действие в `PENDING_PRIVATE_ACTIONS` и просит открыть ЛС бота.
  - При нажатии посторонним игроком показывается alert: «Управление доступно только организатору».
- **Новые пункты в `admin_game_keyboard`:**
  - **«🔒 Приватная» / «🌐 Открытый сбор»** (`admin:<game_id>:toggle_public`) — мгновенно переключает `is_public`.
  - **«📤 Поделиться в чат»** (`switch_inline_query_chosen_chat` с `game_<game_id>`).
  - **«👥 Организаторы»** (`admin:<game_id>:orgs`) — показывается только при `can_manage_organizers(user_id, game)`.
- **Экран «👥 Организаторы» в ЛС:**
  - Показывает владельца и текущих со-организаторов (кнопка `❌ <Имя>` — удалить со-организатора, `callback_data=f"or:{game_id}:{tg_id}"`, ≤ 40 байт).
  - Показывает записавшихся игроков с числовым `telegram_id`, ещё не являющихся организаторами (кнопка `➕ <Имя>` — добавить со-организатора, `callback_data=f"oa:{game_id}:{tg_id}"`, ≤ 40 байт).
  - Кнопка **«👑 Передать владение»** (`admin:<game_id>:transfer_menu`) → выбор нового владельца из со-организаторов/участников (`ot:<game_id>:<tg_id>`) → экран подтверждения (`oc:<game_id>:<tg_id>`).
  - При подтверждении передачи: `created_by = new_owner_id`, `new_owner_id` убирается из `co_organizers`, прежний `created_by` добавляется в `co_organizers`; новому владельцу отправляется ЛС-уведомление.
- **Уведомление «Все оплатили» (`check_and_notify_all_paid`):** отправляется в ЛС каждому ID из `get_game_manager_ids(game)`.

---

## 5. REST API и Mini App

### 5.1. Новые зависимости авторизации (`app/api/dependencies.py`)
- `require_game_manager(game_id: str, user: dict = Depends(get_current_user)) -> tuple[dict, dict]`:
  - Валидирует `ObjectId(game_id)` (400), загружает игру (404), проверяет `can_manage_game(user["telegram_id"], game)` (403).
- `require_game_owner(game_id: str, user: dict = Depends(get_current_user)) -> tuple[dict, dict]`:
  - То же, но проверяет `can_manage_organizers(user["telegram_id"], game)` (403).

### 5.2. Изменения эндпоинтов (`app/api/routers/admin.py` и `games.py`)
С роутера `admin.py` снимается глобальный `Depends(require_admin)`. Префикс `/api/admin` сохраняется для обратной совместимости:

- `POST /api/admin/games` — `Depends(get_current_user)`:
  - Проверяет лимит активных игр (`400 Bad Request` с понятным текстом при превышении).
  - Принимает `is_public: bool = False`.
  - Подставляет персональную `default_location` пользователя (fallback на глобальную).
- `PATCH /api/admin/games/{game_id}` — `require_game_manager`:
  - Поддерживает обновление `is_public: Optional[bool]`.
- `POST /api/admin/games/{game_id}/{cancel,friends/toggle,start,finish,close,payment/start,participants/guest,publish}` и `PATCH /api/admin/games/{game_id}/participants/{participant_id}` — `require_game_manager`:
  - В `payment/start`: реквизиты карты по умолчанию читаются из `users.default_payment_details` текущего организатора (fallback на глобальные только для супер-админа) и при передаче новой карты сохраняются в `users.default_payment_details` этого организатора.
  - В `publish`: каждый `chat_id` из `req.chat_ids` проверяется через `verify_user_can_publish_to_chat`; при наличии хотя бы одного недоступного чата возвращается `403 Forbidden`.
- **Новые эндпоинты (`require_game_owner`):**
  - `POST /api/admin/games/{game_id}/co-organizers` (`{"telegram_id": int}`) — добавляет со-организатора (проверка `telegram_id > 0`, не владелец, лимит ≤ 5).
  - `DELETE /api/admin/games/{game_id}/co-organizers/{telegram_id}` — удаляет со-организатора.
  - `POST /api/admin/games/{game_id}/transfer-ownership` (`{"new_owner_telegram_id": int}`) — передаёт владение, оставляя прежнего владельца в `co_organizers`.
- `GET /api/admin/chats` — `Depends(get_current_user)`:
  - Возвращает только группы, доступные текущему пользователю через `list_accessible_chats`.
- `GET /api/games` (`games.py`, `user = Depends(get_optional_user)`):
  - Параметр `scope: Literal["public", "my", "all"] | None = None`:
    - `scope=public`: только активные игры с `is_public == True`.
    - `scope=my`: требует авторизации (`401` без токена); возвращает активные игры, где `created_by == uid`, `uid in co_organizers`, либо пользователь является активным участником (`confirmed`/`reserve`).
    - `scope=all`: требует `is_super_admin` (`403` иначе); возвращает все активные игры.
    - `scope is None` (обратная совместимость): для анонима — публичные игры; для авторизованного — объединение публичных и своих игр (для супер-админа — все активные).
- `GET /api/games/{game_id}` (`games.py`, `user = Depends(get_optional_user)`):
  - Доступен по прямой ссылке (поддержка приватных игр).
  - `serialize_game` дополняется полями: `created_by`, `co_organizers`, `is_public`, `can_manage` (`bool`), `is_owner` (`bool`).
  - `payment_details` в ответе:
    - Если статус `payment_collection` или `closed` — отдаётся `game.payment_details`.
    - В остальных статусах — предзаполняется из `users.default_payment_details` **только если `can_manage == True`** (иначе пустые строки, чтобы чужая карта не утекала).
- `POST /api/games/{game_id}/payment/status` (`games.py`):
  - Проверка прав организатора (`not_played`, отметка за других участников) переходит с `user.get("role") == "admin"` на `can_manage_game(user["telegram_id"], game)`.

### 5.3. Фронтенд / Telegram Mini App (`frontend/src/`)
- **Deep-linking (`App.tsx`):**
  - При старте парсит `?game_id=<id>` из `window.location.search` и `window.Telegram?.WebApp?.initDataUnsafe?.start_param` (формат `game_<id>`).
  - Если передан `game_id`, сразу открывает вкладку `cabinet` на выбранном матче.
- **`PublicSchedule.tsx`:**
  - Запрашивает `/api/games?scope=public` (только «Открытые сборы»).
- **`CabinetPage.tsx`:**
  - Запрашивает `/api/games?scope=my` (плюс отдельно загружает `initialGameId`, если пришли по прямой ссылке на чужую приватную игру).
  - Вверху страницы: селектор/чипсы активных игр пользователя + кнопка **«➕ Создать игру»** для любого авторизованного пользователя.
  - Новый компонент **`CreateGameModal.tsx`**: поля названия, даты и времени, лимита игроков (дефолт 15), ставки аренды (дефолт 600), длительности (дефолт 90), часов до открытия друзей (дефолт 6) и переключатель «🌐 Открытый сбор». После создания добавляет игру в список и сразу открывает её.
  - `AdminControls` и управление участниками в `RosterList` рендерятся по `game.can_manage` (а не `isAdmin`).
- **`AdminControls.tsx`:**
  - Кнопка **«📤 Поделиться в чат»**: в Telegram Mini App вызывает нативный `Telegram.WebApp.switchInlineQuery("game_" + gameId, ["groups", "users"])`; вне TMA копирует прямую ссылку `${window.location.origin}/app?game_id=${gameId}` с toast-индикатором.
  - Переключатель **«🔒 Приватная / 🌐 Открытый сбор»** (`PATCH /api/admin/games/{id}` с `is_public`).
  - Кнопка **«👥 Организаторы»** (видна при `game.is_owner`): новый компонент **`OrganizersModal.tsx`** — список со-организаторов, добавление из участников с `telegram_id`, удаление, передача владения с подтверждением.
  - В модалке «📢 Опубликовать в группы»: если у пользователя нет привязанных групп, показывается подсказка: поделиться в любой чат через «📤 Поделиться в чат» (без добавления бота) или добавить бота обычным участником в свою группу для уведомлений и фотоотчётов.
- **`useTelegram.ts`:** добавить типизированный хелпер `switchInlineQuery(query, chatTypes)` и чтение `startParam`.

---

## 6. Граничные случаи и эксплуатационные требования

1. **Настройка в `@BotFather` (разовая ручная операция перед релизом):**
   - `/setinline` — включить Inline Mode для бота.
   - `/setinlinefeedback` — установить `100%`, чтобы бот получал `chosen_inline_result` с `inline_message_id`.
2. **Колбэки без `callback.message`:** все обработчики (`game:`, `pay:`, `admin:`, `vr:`) проверяют наличие `callback.message` перед чтением `chat.id` или вызовом `edit_text`.
3. **Устаревшие inline-карточки:** автоматическое удаление невалидных `inline_message_id` при ошибке `MESSAGE_ID_INVALID` / `inline message not found`.
4. **Бот без прав админа в группе:** `delete_message_safely` не падает при `TelegramBadRequest` / `TelegramForbiddenError`; все групповые сценарии работают с ролью обычного участника.
5. **Очистка неактивных чатов и вышедших пользователей:** `list_accessible_chats` и `verify_user_can_publish_to_chat` поддерживают актуальность `chats.is_active` и `chats.member_ids`.
6. **Гости и друзья не могут стать организаторами:** выборка кандидатов фильтрует только участников с числовым `telegram_id`.

---

## 7. План тестирования и верификации

1. **Unit-тесты (`tests/test_permissions.py`):**
   - Все комбинации ролей (`owner`, `co_organizer`, `super_admin`, `player`) для `can_manage_game`, `can_manage_organizers`, `get_game_manager_ids`.
   - Персональные настройки `UserRepository` (`default_payment_details`, `default_location`) и отсутствие утечки чужой карты.
   - Изоляция чатов (`ChatRepository` + `list_accessible_chats` + `verify_user_can_publish_to_chat`, включая обработку `left`, `kicked` и `TelegramForbiddenError`).
2. **Тесты Telegram-бота (`tests/test_bot_multi_organizer.py`):**
   - `/new_game` обычным пользователем (в ЛС и в группе без прав админа) + срабатывание лимита 5 активных игр.
   - `/my_games`, `inline_query` (по `game_<id>` и пустому запросу), `chosen_inline_result` и lazy capture `inline_message_id`.
   - `update_game_message` с одновременным обновлением групповых и inline-карточек + удаление мёртвого `inline_message_id`.
   - Нажатие `⚙️ Управление` на inline-карточке (`callback.message is None`) организатором и посторонним игроком.
   - Добавление/удаление со-организатора и передача владения через ЛС-меню.
   - Изоляция групповых команд (`/game_settings` открывает игру вызвавшего организатора, а не чужую игру в том же чате).
   - Рассылка «Все оплатили» владельцу и со-организаторам.
3. **Тесты REST API (`tests/test_api_multi_organizer.py`):**
   - `POST /api/admin/games` обычным пользователем + лимит активных игр.
   - `403` при попытке постороннего пользователя редактировать/отменять/запускать оплаты/менять состав чужой игры.
   - Разделение прав со-организатора (может управлять игрой, но `403` на управление организаторами/передачу владения) и владельца/супер-админа.
   - `GET /api/games?scope=public` vs `scope=my` vs `scope=all`, плюс доступ по прямой ссылке `GET /api/games/{id}` с корректными `can_manage`, `is_owner` и приватностью `payment_details`.
   - Изоляция `GET /api/admin/chats` и `403` при попытке `POST /publish` в чужой чат.
   - Персональная карта организатора в `payment/start` (не перезаписывает карту другого организатора).
4. **Регрессия и сборка фронтенда:**
   - Обновление существующих тестов, проверявших старое ограничение «только админ».
   - Полный прогон `./.venv/bin/pytest`.
   - Проверка сборки фронтенда `npm --prefix frontend run build`.
