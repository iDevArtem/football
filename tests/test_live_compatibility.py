"""Regression boundary for existing games without a session."""

import pytest

from tests import test_games_api_v2
from tests.test_games_api_v2 import _future_iso, auth_headers_for, seed_user

api_env = test_games_api_v2.api_env


@pytest.mark.parametrize("start", [False, True])
def test_plain_game_manual_reserve_and_review(api_env, start):
    db, client = api_env.db, api_env.client
    users = [seed_user(db, display_name=f"Player {i}", telegram_id=600 + i) for i in range(6)]
    owner, *players = map(auth_headers_for, users)
    created = client.post(
        "/games",
        headers=owner,
        json={
            "title": "Test",
            "start_at": _future_iso(),
            "max_players": 4,
            "is_public": True,
        },
    )
    gid = created.json()["id"]
    game, admin = f"/games/{gid}", f"/admin/games/{gid}"
    for headers in players:
        assert client.post(game + "/join", headers=headers).is_success
    pid = client.get(game, headers=players[0]).json()["participants"][0]["id"]
    assert client.patch(f"{admin}/participants/{pid}", headers=owner, json={"status": "reserve"}).is_success
    before = client.get(game, headers=owner).json()["participants"]
    assert client.post(game + "/join", headers=players[0]).json()["status"] == "reserve"
    assert client.get(game, headers=owner).json()["participants"] == before
    if start:
        assert client.post(admin + "/start", headers=owner).is_success
    assert client.post(admin + "/finish", headers=owner, json={}).is_success
    data = client.get(game, headers=owner).json()
    assert "live_summary" not in data and data["status"] == "finished"
    assert "live" not in db.games.docs[0]
    payload = {
        "expected_roster": {p["id"]: p["status"] for p in before},
        "expected_not_played_ids": [],
        "excluded_participant_ids": [before[0]["id"]],
        "duration_minutes": 90,
        "hourly_rate": 600,
    }
    result = client.post(admin + "/payment/start", json=payload, headers=owner)
    assert result.json()["price_per_player"] == 225
    assert next(p["amount"] for p in db.payments.docs if str(p["participant_id"]) == pid) == 225
    assert client.post(admin + "/close", headers=owner).is_success
    assert client.get("/games/history", headers=owner).json()[0]["id"] == gid


def test_reserve_queue_skips_manual_entries_and_hides_other_players_ranks(api_env):
    db, client = api_env.db, api_env.client
    users = [seed_user(db, display_name=f"Player {i}", telegram_id=710 + i) for i in range(8)]
    owner, *players = map(auth_headers_for, users)
    created = client.post(
        "/games",
        headers=owner,
        json={"title": "Queue", "start_at": _future_iso(), "max_players": 4, "is_public": True},
    )
    gid = created.json()["id"]
    game = f"/games/{gid}"

    def roster(headers):
        return client.get(game, headers=headers).json()["participants"]

    for headers in players[:4]:
        assert client.post(game + "/join", headers=headers).is_success
    pid = roster(owner)[0]["id"]
    manual = client.patch(f"/admin{game}/participants/{pid}", headers=owner, json={"status": "reserve"})
    assert manual.is_success
    for headers in players[4:]:
        assert client.post(game + "/join", headers=headers).is_success

    queue = [p for p in roster(owner) if p["status"] == "reserve"]
    assert [p["queue_number"] for p in queue] == [None, 1, 2]
    assert queue[0]["id"] == pid
    assert [p["queue_number"] for p in roster(players[0]) if "queue_number" in p] == [None]
    assert [p["queue_number"] for p in roster(players[5]) if "queue_number" in p] == [1]
    assert all("queue_number" not in p for p in roster(players[2]))
    assert all("queue_number" not in p for p in roster({}))

    assert client.post(game + "/leave", headers=players[1]).is_success
    after = {p["id"]: p for p in roster(owner)}
    assert after[pid]["status"] == "reserve" and after[pid]["queue_number"] is None
    assert after[queue[1]["id"]]["status"] == "confirmed"
    assert "queue_number" not in after[queue[1]["id"]]
    assert after[queue[2]["id"]]["queue_number"] == 1
