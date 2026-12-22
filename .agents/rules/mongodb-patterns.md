# Правила работы с MongoDB и PyMongo AsyncMongoClient

## 1. Идентификаторы и индексы

- Проверяйте тип поля по документу и [индексам](../../app/db/mongo.py). Для ссылок на игры, участников, пользователей и клубы используйте `bson.ObjectId`. Проверяйте строковые ID из HTTP и Telegram до преобразования или используйте преобразование в соответствующем репозитории.
- `created_by` игры, `co_organizers`, `user_id` и `added_by_user_id` ссылаются на `users._id`. Для `join_player(game, user)` нужен словарь аккаунта с идентификатором. Числовые `telegram_id` и `chat_id` относятся к Telegram.
- В коллекции [settings](../../app/repositories/settings.py) значения `_id` строковые — `default_location` и `default_payment_details`. Сохраняйте их при чтении и обновлении.

## 2. Создание и обновление документов

- Не задавайте одно поле одновременно в `$set` и `$setOnInsert`. В [оплатах](../../app/repositories/payments.py) при `upsert` поля связи и дата создания задаются при вставке, изменяемые поля — в `$set`.
- В [join_player](../../app/repositories/participants.py) ищите игрока по `game_id`, `user_id` и `type=player`. Обновляйте найденный документ или вставляйте новый. Сохраняйте обработку `DuplicateKeyError` при конкурентной вставке. Уникальный индекс пары игры и пользователя действует только для игроков с `user_id` типа `ObjectId`.
- У друзей и гостей `user_id` равен `None`. Поле `added_by_user_id` хранит ID добавившего. Для них допустимо несколько записей в одной игре.
- В [add_co_organizer](../../app/repositories/games.py) при положительном лимите сохраняйте проверку свободного места в фильтре `update_one` вместе с `$addToSet`. Между чтением игры и записью другой запрос может занять последнее место. При нулевом лимите добавление нового соорганизатора отклоняется до записи.

## 3. Пересчёт состава

- Изменяйте состав через [ParticipantRepository](../../app/repositories/participants.py). Внутри уже захваченной блокировки игры пересчитывайте состав через `_normalize_roster_unlocked(game_id, max_players)`. Повторный захват той же `asyncio.Lock` через `normalize_roster` заблокирует выполнение. Блокировка действует внутри процесса.
- Передавайте в `add_friend` лимит `max_friends_per_game` из [Settings](../../app/config/settings.py). Под `roster_lock` считайте только друзей этого пригласившего в этой игре со статусами `confirmed` и `reserve`. Гости организатора в лимит не входят. См. [совместные проверки API и бота](../../tests/test_games_api_v2.py).
- [update_format](../../app/repositories/games.py) для HTTP и Telegram проверяет статус, меняет вместимость и вызывает `_normalize_roster_unlocked` под одной блокировкой. Повторный пересчёт в обработчике не нужен. [LIVE](../../app/CODEMAP.md#live) использует ту же блокировку для сверки состава и старта. Строковые ID внутри снимка LIVE сопоставляются с ObjectId исходных документов.
- Нормализация рассматривает только `confirmed` и `reserve`, сортирует по `position` и затем `_id`. Записи с `manual_reserve=True` остаются в резерве и не занимают места. Из остальных первые `max_players` получают `confirmed`. При записи результата сохраняйте фильтр активных статусов, чтобы не вернуть выбывших в состав.

## 4. Позиция в очереди

- `next_position` увеличивает `games.last_position` через `$inc`. Для старых игр без счётчика есть инициализация по последней позиции.
- Новая запись и возвращение после `declined` или `removed` получают позицию в конце. Для повторной самостоятельной записи [API](../../app/api/routers/games.py) и [бот](../../app/bot/handlers.py) вызывают `join_player(..., keep_active=True)`. Активный игрок сохраняет позицию и `manual_reserve`. По умолчанию `keep_active=False` сохраняет позицию и сбрасывает флаг. Этот вариант использует `admin_add_player`.
- При ручном переводе в основу `move_to_confirmed` назначает приоритетную позицию. `move_to_reserve` переносит участника в конец и устанавливает `manual_reserve`. Оба метода пересчитывают состав при наличии игры.

Проверки — [счётчик и частичный индекс](../../tests/test_roster_atomic.py), [конкурентная запись и ручной резерв](../../tests/test_audit_fixes.py), [переход из резерва](../../tests/test_canonical_games_and_access.py).

## 5. Время

- Храните системные метки и `start_at` в UTC. Для текущего времени используйте `datetime.now(timezone.utc)`. Клиент MongoDB настроен на возврат дат с часовым поясом UTC.
- Для старых значений из базы без часового пояса допустимо `dt.replace(tzinfo=timezone.utc)`. Для даты с часовым поясом используйте `dt.astimezone(timezone.utc)`. Локальное время из команды разбирайте через [parse_date_time и to_utc](../../app/utils/dates.py) с `DEFAULT_TIMEZONE`.

## 6. Отметки об оплате

- При запуске сбора из API и бота вызывайте [payment_roster и start_collection](../../app/services/payment_collection.py) под одной блокировкой `roster_lock` для матча. Сверяйте переданный состав и отметки «не играл» до записи. `ensure_for_game` сохраняет оплату включённого игрока со статусом `paid`. После подготовки оплат переводите игру в `payment_collection` только из `finished`.
- [PaymentRepository](../../app/repositories/payments.py) хранит одну запись на пару `game_id` и `participant_id`. При проверке результата `mark_paid_by_user` и обновления существующей записи в `mark_by_participant_id` используйте `matched_count`. При вставке через `upsert` учитывайте также `upserted_id`.
- Кнопки вызывают `toggle_payment_by_user` или `toggle_payment_method`. Повторный выбор того же способа снимает отметку и возвращает `pending`, другой способ меняет `card` на `cash` или обратно. Сохраняйте проверку исходного статуса в фильтре обновления.
- `mark_not_played_by_user` возвращает `False`. Статус `not_played` задаёт организатор при проверке состава или через `mark_by_participant_id` с соответствующими правами. Исключённым при расчёте присваивается нулевая сумма.

Проверки — [исключения при расчёте](../../tests/test_payment_roster_verification.py) и [права, методы оплаты и отмена](../../tests/test_payment_toggle_repo.py).
