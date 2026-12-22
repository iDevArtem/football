---
name: roster-management
description: Manage, simulate, and verify game lifecycles, roster normalizations, reserve promotions, friends limit rules, and payment collection in Football Telegram Bot.
---

# Управление составом и жизненным циклом игр

При изменении состава сверьте [правила MongoDB](../../rules/mongodb-patterns.md), [сценарии API](../../../app/CODEMAP.md#матч-и-состав) и [обработчики Telegram](../../../app/bot/CODEMAP.md#команды-и-диалоги). Выполняйте проверки из корня проекта с установленными [тестовыми зависимостями](../../../requirements-dev.txt).

## Что проверить при изменении матча

1. **Создание.** Пользователь может создать игру в личке или группе через [короткую или полную команду](../../../README.md#создание-через-telegram) либо через API. Для клубной игры проверьте роль. [GameRepository](../../../app/repositories/games.py) создаёт матч со статусом `registration_open` и флагом `friends_allowed=False`. API допускает явный `max_players` от 2 до 60. В боте проверьте [границы формата](../../../app/config/limits.py) и итоговую вместимость `teams_count × players_per_team` до 60 мест. При создании и передаче матча проверьте `MAX_ACTIVE_GAMES_PER_USER` для будущего владельца, кроме суперадминов.
2. **Очередь.** [ParticipantRepository](../../../app/repositories/participants.py) распределяет активных участников по `position` и `_id`. Когда место освобождается, в основу переходит первый резервист без `manual_reserve`. При повторном «Буду» и самостоятельной записи через API `join_player(..., keep_active=True)` сохраняет позицию и ручной резерв. При возвращении после отказа или удаления игрок получает новую позицию в конце. [update_format](../../../app/repositories/games.py) проверяет статус и пересчитывает состав под общей блокировкой для бота и [API](../../../app/api/routers/admin.py). [Явка LIVE](../../../docs/live.md#до-старта) хранится отдельно от регистрации и оплаты.
3. **Друзья.** [open_friends_job](../../../app/services/scheduler.py) открывает набор при свободных местах в `registration_open` после задержки от создания матча. `/open_friends` открывает его сразу, `/close_friends` подавляет автооткрытие. Проверьте флаг и срок ещё раз при вводе имени. API и бот передают в `add_friend` значение [MAX_FRIENDS_PER_GAME](../../../app/config/settings.py) через `max_friends`. Считайте друзей одного пригласившего в основе и резерве этой игры. При нуле проверьте запрет добавления и возможность отменить запись своего друга, пока открыта общая запись. Гость организатора имеет отдельный тип `guest`.
4. **Расчёт.** Команда `/finish_game` предлагает отправить отчёт или пропустить его. После завершения матча игра получает статус `finished`. Для запуска сбора проверьте состав через `/payments` или меню. Резерв по умолчанию исключён, организатор может включить игравшего резервиста и исключить игрока основы. Для [расчёта](../../../app/services/payment_collection.py) берите `hourly_rate`, фактическую длительность (1–600 минут) и число игравших. Проверьте отказ при изменении состава или отметок после проверки (HTTP 409 в API). [ensure_for_game](../../../app/repositories/payments.py) создаёт или обновляет оплаты до перехода в `payment_collection`. Исключённые получают `not_played` и нулевую сумму.
5. **Отметки и закрытие.** Игрок может выбрать карту или наличные за себя и своих друзей. Повторный выбор того же способа отменяет отметку. Статус «Не играл» выставляет организатор. `finished` и `payment_collection` ещё входят в лимит активных игр. В историю попадают `closed` и `cancelled`.

## Проверка очереди без внешних сервисов

Сценарий использует [FakeDB из тестов](../../../tests/test_canonical_games_and_access.py). Он проверяет четыре места, пятого игрока в резерве и его переход в основу после отказа. Все данные остаются в памяти.

```bash
.venv/bin/python - <<'PY'
import asyncio
from datetime import datetime, timedelta, timezone

from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from tests.test_canonical_games_and_access import FakeDB, _make_user


async def check_roster():
    db = FakeDB()
    roster = ParticipantRepository(db)
    players = [_make_user(f"Игрок {i}") for i in range(1, 6)]
    game = await GameRepository(db).create_game(
        title="Проверка резерва",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=players[0]["_id"],
        teams_count=2,
        players_per_team=2,
    )
    for player in players:
        await roster.join_player(game, player)

    before = await roster.list_by_game(game["_id"])
    assert [p["status"] for p in before] == ["confirmed"] * 4 + ["reserve"]
    assert before[-1]["user_id"] == players[-1]["_id"]

    await roster.decline_player(game, players[0]["_id"])
    after = await roster.list_by_game(game["_id"])
    confirmed = [p["user_id"] for p in after if p["status"] == "confirmed"]
    assert confirmed == [player["_id"] for player in players[1:]]
    print("Пятый игрок перешёл из резерва в основу")


asyncio.run(check_roster())
PY
```

## Точечные тесты

Выберите нужный сценарий по порядку команд — очередь и ручной резерв, закрытие приглашений и формат, общий лимит друзей, расчёт и отметки оплаты.

```bash
.venv/bin/python -m pytest -q tests/test_roster_atomic.py tests/test_audit_fixes.py::test_normalize_roster_respects_manual_reserve_and_guards_status
.venv/bin/python -m pytest -q tests/test_audit_fixes.py::test_close_friends_suppresses_scheduler_reopen tests/test_games_api_v2.py::test_create_and_edit_game_with_custom_format
.venv/bin/python -m pytest -q tests/test_games_api_v2.py::test_friend_quota_is_shared_across_bot_and_http tests/test_bot_game_flow.py::test_disabling_friends_hides_only_add_and_blocks_stale_prompt
.venv/bin/python -m pytest -q tests/test_payment_roster_verification.py tests/test_payment_toggle_repo.py
```
