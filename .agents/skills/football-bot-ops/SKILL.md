---
name: football-bot-ops
description: Run, test, monitor, and troubleshoot the Football Telegram Bot and its MongoDB container in development and production environments.
---

# Football Bot — запуск и диагностика

Работайте из корня проекта. Для подготовки Python 3.12, Node.js и локальной MongoDB используйте [быстрый запуск](../../../README.md#быстрый-запуск). Для тестов нужны зависимости из [requirements-dev.txt](../../../requirements-dev.txt).

## Перед запуском

- В корневой `.env` перенесите только серверные параметры из [.env.example](../../../.env.example). Поля `VITE_*` вызывают `extra_forbidden` в [Settings](../../../app/config/settings.py). В `frontend/.env` укажите `VITE_API_BASE_URL` с адресом API без суффикса `/api`. Сверьте адрес клиента с `WEBAPP_URL` и `CORS_ORIGINS`.
- При необходимости добавьте в серверное окружение `MAX_ACTIVE_GAMES_PER_USER`, `MAX_FRIENDS_PER_GAME` и `MAX_CO_ORGANIZERS_PER_GAME`. В `.env.example` их нет. Допустимы целые значения от нуля. Значения по умолчанию указаны в [настройках](../../../README.md#настройки).
- Убедитесь, что `MONGO_URL` ведёт к локальной базе разработки. [init_mongo](../../../app/db/mongo.py) создаёт индексы при запуске. Имя прикладной базы из URL имеет приоритет над `MONGO_DB_NAME`. Для баз `admin`, `local` и `config` используется `MONGO_DB_NAME`.
- Задайте собственный случайный `JWT_SECRET` длиной от 32 символов. Для Telegram используйте `BOT_TOKEN` и `BOT_USERNAME` отдельного бота разработки. `ADMIN_TELEGRAM_IDS` нужен только для назначения суперадминов через настройки.
- Если нужен только API, оставьте `BOT_TOKEN` и `BOT_USERNAME` пустыми. При пустом токене или префиксе `test` [lifespan](../../../app/main.py) пропускает и polling, и планировщик. Подключение к MongoDB остаётся обязательным.

## Локальная проверка

Проверить импорт, запуск с подменами внешних сервисов и создание игры в личке можно без запуска рабочего бота.

```bash
.venv/bin/python -c "import app.main"
.venv/bin/python -m pytest -q tests/test_lifespan.py tests/test_sync_and_health.py tests/test_new_game_short.py
```

Для локального запуска выполните `.venv/bin/python -m app.main`. В другом терминале проверьте `curl -fsS http://localhost:8000/health`. Для работы с интерфейсом запустите `npm --prefix frontend run dev`.

## Диагностика

| Симптом | Что проверить |
| --- | --- |
| `ServerSelectionTimeoutError` | Проверьте доступность MongoDB из окружения сервера. Для приложения на хосте проверьте опубликованный порт контейнера, для контейнера приложения — имя сервиса в общей сети. |
| `TelegramUnauthorizedError` | Проверьте, что процесс использует актуальный токен нужного бота. Не выводите токен или строку подключения в лог или ответ. |
| API отвечает, бот молчит | `/health` возвращает 503 при недоступности MongoDB или остановке запущенной задачи polling. Если задача не создавалась, поле `bot_polling` тоже показывает `running`. Проверьте параметры запуска и логи polling. |
| `/new_game` не создаёт игру | [Команда](../../../app/bot/handlers.py) работает в личке, группе и супергруппе. Проверьте [формат и будущую дату](../../../README.md#создание-через-telegram), `DEFAULT_TIMEZONE`, произведение числа команд и игроков (до 60 мест) и лимит активных игр создателя. Суперадмин освобождён от лимита активных игр. В чате активного клуба нужны права владельца, менеджера клуба или суперадмина. |
| В боте и приложении разные ограничения | Сверьте адрес API и ответ `GET /auth/config` (поле `limits`) с [границами полей](../../../app/config/limits.py) и лимитом активных игр. Лимиты друзей и соорганизаторов проверяйте в `GET /games/{game_id}`. После изменения настроек перезапустите локальный сервер и заново откройте форму. Проверьте [общие сценарии API и бота](../../../tests/test_games_api_v2.py). |
| Карточка не обновляется в одном чате | Пройдите по [цепочке синхронизации](../../../app/bot/CODEMAP.md#если-обновилась-только-одна-карточка). Для клубной рассылки в личку проверьте также `bot_started` и `notify_dm_games`. |

В Coolify у MongoDB, API и фронтенда отдельные ресурсы. Смотрите вкладку Logs нужного ресурса. [Backend](../../../Dockerfile) слушает порт 8000, проверка — `/health`. [Frontend](../../../frontend/Dockerfile) слушает порт 80, `/healthz` проверяет только Nginx.
