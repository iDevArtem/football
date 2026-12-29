import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FORMAT_PRESETS,
  calculateMatchCost,
  formatPreviewDate,
  getDefaultGameDate,
  getLocationLabel,
  inferFormatFromMaxPlayers,
  pluralizeRu,
  validateCreateGameForm,
  type CreateGameFormValues,
} from "./createGame.ts";

const limits = {
  min_players: 2, max_players: 60,
  min_teams: 2, max_teams: 10,
  min_players_per_team: 2, max_players_per_team: 15,
  min_hourly_rate: 0, max_hourly_rate: 100000,
  min_duration_minutes: 15, max_duration_minutes: 480,
  min_friends_hours: 0, max_friends_hours: 168,
  max_game_title_length: 120,
};

describe("FORMAT_PRESETS", () => {
  it("contains the 5 expected match formats", () => {
    assert.deepEqual([...FORMAT_PRESETS], [5, 6, 7, 8, 11]);
  });
});

describe("inferFormatFromMaxPlayers", () => {
  it("infers 3x5 for 15 players", () => {
    assert.deepEqual(inferFormatFromMaxPlayers(15, limits), {
      teamsCount: 3,
      playersPerTeam: 5,
    });
  });

  it("infers 2 teams for even counts up to 30", () => {
    assert.deepEqual(inferFormatFromMaxPlayers(12, limits), {
      teamsCount: 2,
      playersPerTeam: 6,
    });
    assert.deepEqual(inferFormatFromMaxPlayers(22, limits), {
      teamsCount: 2,
      playersPerTeam: 11,
    });
  });

  it("infers 3 teams for odd multiples of 3", () => {
    assert.deepEqual(inferFormatFromMaxPlayers(9, limits), {
      teamsCount: 3,
      playersPerTeam: 3,
    });
  });
});

describe("calculateMatchCost", () => {
  it("matches server rounding when rent is exactly half a hryvnia above an integer", () => {
    assert.deepEqual(calculateMatchCost(601, 30, 2), { totalRent: 300, perPlayer: 150 });
    assert.deepEqual(calculateMatchCost(603, 30, 2), { totalRent: 302, perPlayer: 151 });
  });

  it("calculates total rent and rounded-up per-player share", () => {
    assert.deepEqual(calculateMatchCost(600, 90, 15), {
      totalRent: 900,
      perPlayer: 60,
    });
    assert.deepEqual(calculateMatchCost(600, 120, 14), {
      totalRent: 1200,
      perPlayer: 86,
    });
  });

  it("handles zero hourly rate cleanly", () => {
    assert.deepEqual(calculateMatchCost(0, 90, 15), {
      totalRent: 0,
      perPlayer: 0,
    });
  });

  it("returns zeros for empty, invalid, or negative intermediate values", () => {
    assert.deepEqual(calculateMatchCost("", "90", ""), {
      totalRent: 0,
      perPlayer: 0,
    });
    assert.deepEqual(calculateMatchCost(-10, 90, 15), {
      totalRent: 0,
      perPlayer: 0,
    });
    assert.deepEqual(calculateMatchCost("abc", "90", "0"), {
      totalRent: 0,
      perPlayer: 0,
    });
    assert.deepEqual(calculateMatchCost("1e308", "120", "15"), {
      totalRent: 0,
      perPlayer: 0,
    });
  });
});

describe("formatPreviewDate", () => {
  it("formats YYYY-MM-DD as Russian day + genitive month", () => {
    assert.equal(formatPreviewDate("2026-12-16"), "16 декабря");
    assert.equal(formatPreviewDate("2026-01-05"), "5 января");
  });

  it("returns fallback label for empty or invalid date", () => {
    assert.equal(formatPreviewDate(""), "Дата не указана");
    assert.equal(formatPreviewDate("invalid"), "Дата не указана");
  });
});

describe("pluralizeRu", () => {
  it("picks correct Russian plural form", () => {
    assert.equal(pluralizeRu(1, "команда", "команды", "команд"), "команда");
    assert.equal(pluralizeRu(3, "команда", "команды", "команд"), "команды");
    assert.equal(pluralizeRu(5, "команда", "команды", "команд"), "команд");
    assert.equal(pluralizeRu(11, "команда", "команды", "команд"), "команд");
    assert.equal(pluralizeRu(21, "команда", "команды", "команд"), "команда");
  });
});

describe("getDefaultGameDate & getLocationLabel", () => {
  it("returns tomorrow in YYYY-MM-DD format", () => {
    assert.equal(
      getDefaultGameDate(new Date(2026, 11, 15, 10, 0, 0)),
      "2026-12-16"
    );
  });

  it("prefers location title over address", () => {
    assert.equal(
      getLocationLabel({ title: " Арена Спорт ", address: "ул. Мира 1" }),
      "Арена Спорт"
    );
    assert.equal(
      getLocationLabel({ title: "", address: " ул. Мира 1 " }),
      "ул. Мира 1"
    );
    assert.equal(getLocationLabel(null), "");
  });
});

describe("validateCreateGameForm", () => {
  const fixedNow = new Date("2026-12-15T12:00:00").getTime();

  function makeValid(
    overrides: Partial<CreateGameFormValues> = {}
  ): CreateGameFormValues {
    return {
      title: "Футбол",
      date: "2026-12-16",
      time: "19:00",
      venue: "Арена Спорт",
      city: "Кропивницкий",
      selectedClubId: "",
      teamsCount: "3",
      playersPerTeam: "5",
      maxPlayers: "15",
      hourlyRate: "600",
      durationMinutes: "90",
      friendsOpenAfterHours: "6",
      isPublic: true,
      baseDefaultLocation: null,
      ...overrides,
    };
  }

  it("keeps the gathering stage separate from public visibility", () => {
    const result = validateCreateGameForm(makeValid({ status: "gathering", isPublic: false, venue: "" }), limits, fixedNow);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.payload.status, "gathering");
      assert.equal(result.payload.is_public, false);
      assert.equal(result.payload.location_pending, true);
    }
  });

  it("builds valid payload for personal game with city and custom venue", () => {
    const res = validateCreateGameForm(makeValid(), limits, fixedNow);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.payload.title, "Футбол");
      assert.equal(res.payload.teams_count, 3);
      assert.equal(res.payload.players_per_team, 5);
      assert.equal(res.payload.max_players, 15);
      assert.equal(res.payload.hourly_rate, 600);
      assert.equal(res.payload.duration_minutes, 90);
      assert.equal(res.payload.friends_open_after_hours, 6);
      assert.equal(res.payload.is_public, true);
      assert.equal(res.payload.city, "Кропивницкий");
      assert.equal(res.payload.club_id, undefined);
      assert.deepEqual(res.payload.location, {
        title: "Арена Спорт",
        address: "",
      });
    }
  });

  it("keeps the venue address, setting and short hint separate", () => {
    const result = validateCreateGameForm(makeValid({
      venueSetting: "Зал", venueAddress: " Полевая, 8 ", venueHint: " Со двора ",
    }), limits, fixedNow);
    assert.equal(result.ok, true);
    if (result.ok) assert.deepEqual(result.payload.location, {
      title: "Арена Спорт", address: "Полевая, 8", setting: "Зал", hint: "Со двора",
    });
  });

  it("includes club_id and omits city for club game", () => {
    const defaultLoc = {
      title: "Арена Спорт",
      address: "ул. Мира 1",
    };
    const res = validateCreateGameForm(
      makeValid({
        selectedClubId: "club_123",
        baseDefaultLocation: defaultLoc,
      }),
      limits, fixedNow
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.payload.club_id, "club_123");
      assert.equal(res.payload.city, undefined);
      assert.deepEqual(res.payload.location, defaultLoc);
    }
  });

  it("allows free games with hourlyRate = 0", () => {
    const res = validateCreateGameForm(makeValid({ hourlyRate: "0" }), limits, fixedNow);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.payload.hourly_rate, 0);
    }
  });

  it("rejects empty title", () => {
    const res = validateCreateGameForm(makeValid({ title: "   " }), limits, fixedNow);
    assert.deepEqual(res, { ok: false, error: "Введите название игры" });
  });

  it("rejects past date/time", () => {
    const res = validateCreateGameForm(
      makeValid({ date: "2026-12-15", time: "10:00" }),
      limits, fixedNow
    );
    assert.deepEqual(res, { ok: false, error: "Нельзя создать игру в прошлом" });
  });

  it("uses narrower server limits and accepts a 120-character title", () => {
    assert.equal(validateCreateGameForm(makeValid({ title: "я".repeat(120) }), limits, fixedNow).ok, true);
    for (const override of [
      { max_players: 14 }, { max_teams: 2 }, { min_players_per_team: 6 },
      { max_hourly_rate: 599 }, { max_duration_minutes: 89 }, { max_friends_hours: 0 },
      { max_game_title_length: 5 },
    ]) {
      assert.equal(validateCreateGameForm(makeValid(), { ...limits, ...override }, fixedNow).ok, false);
    }
  });

  it("infers a legal format for every allowed roster cap", () => {
    for (let cap = limits.min_players; cap <= limits.max_players; cap++) {
      const { teamsCount, playersPerTeam } = inferFormatFromMaxPlayers(cap, limits);
      assert.ok(teamsCount >= limits.min_teams && teamsCount <= limits.max_teams);
      assert.ok(playersPerTeam >= limits.min_players_per_team && playersPerTeam <= limits.max_players_per_team);
    }
  });

  it("rejects out-of-range numeric bounds", () => {
    assert.deepEqual(
      validateCreateGameForm(makeValid({ teamsCount: "1" }), limits, fixedNow),
      {
        ok: false,
        error: "Количество команд должно быть целым числом от 2 до 10",
      }
    );
    assert.deepEqual(
      validateCreateGameForm(makeValid({ playersPerTeam: "16" }), limits, fixedNow),
      {
        ok: false,
        error: "Игроков в команде должно быть целым числом от 2 до 15",
      }
    );
    assert.deepEqual(
      validateCreateGameForm(makeValid({ maxPlayers: "61" }), limits, fixedNow),
      {
        ok: false,
        error: "Лимит игроков должен быть целым числом от 2 до 60",
      }
    );
    assert.deepEqual(
      validateCreateGameForm(makeValid({ durationMinutes: "10" }), limits, fixedNow),
      {
        ok: false,
        error: "Длительность должна быть от 15 до 480 минут",
      }
    );
    assert.deepEqual(
      validateCreateGameForm(
        makeValid({ friendsOpenAfterHours: "200" }),
        limits, fixedNow
      ),
      {
        ok: false,
        error: "Задержка открытия друзей должна быть от 0 до 168 часов",
      }
    );
    assert.deepEqual(
      validateCreateGameForm(makeValid({ hourlyRate: "100001" }), limits, fixedNow),
      {
        ok: false,
        error: "Ставка за час должна быть целым числом от 0 до 100000",
      }
    );
  });
});
