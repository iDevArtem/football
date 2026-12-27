import { it } from "node:test";
import assert from "node:assert/strict";
import type { Football, Meeting, Scores } from "../../types/football";
import { awards } from "../../types/football.ts";
import { availableTabs, currentTab, fieldTime, medalList, recentResults, activeVotes } from "./profile.ts";

it("shows the profile alone when a club cannot see sporting data, including on deep links", () => {
  const visible = availableTabs({}, false);
  assert.deepEqual(visible, ["player"]);
  for (const key of ["skills", "rating", "awards", "private", "constructor", null])
    assert.equal(currentTab(key, visible), "player");
});
it("keeps statistics, self assessment, ratings and history independently shareable", () => {
  const scores = { PAC: 6, SHO: 5, PAS: 4, DRI: 9, DEF: 8, PHY: 7 } as Scores;
  const stats = { meetings: 0, matches: 0 } as Football["stats"];
  assert.deepEqual(availableTabs({ stats }, false), ["player", "rating"]);
  assert.deepEqual(availableTabs({ history: [] }, false), ["player", "rating"]);
  assert.deepEqual(availableTabs({ ratings: { scores, raters: 2 } }, false), ["player", "skills"]);
  assert.deepEqual(availableTabs({ profile: { level: null, formats: [], self_scores: scores } }, false), [
    "player",
    "skills",
  ]);
  const data = { settings: { self_scores: scores } } as Football;
  assert.deepEqual(availableTabs(data, false), ["player"]);
  assert.deepEqual(availableTabs(data, true), ["player", "skills"]);
  assert.equal(currentTab("rating", availableTabs({ stats }, true)), "rating");
});
it("only renders locked milestones and the source of an award for the owner", () => {
  const source = { code: "goal" as const, game_id: "abc", title: "Игры", revision: 3 };
  const data = { achievements: [source] };
  const mine = medalList(data, true);
  assert.deepEqual(mine.map((x) => x.code).sort(), Object.keys(awards).sort());
  assert.deepEqual(
    mine.filter((x) => x.earned).map((x) => x.source),
    [source],
  );
  assert.deepEqual(medalList(data, false), [{ code: "goal", earned: true, source: undefined }]);
  assert.deepEqual(medalList({ achievements: [] }, false), []);
  assert.deepEqual(medalList({}, true), []);
});
const row = (id: string, ids: number[]) =>
  ({ game_id: id, games: ids.map((match_id) => ({ match_id })) }) as Meeting;
it("opens the correct meeting for each of the five most recent mini-matches without changing history", () => {
  const history = [row("new", [1, 2]), row("old", [1, 2, 3, 4])];
  assert.deepEqual(
    recentResults(history).map(({ row, game }) => row.game_id + game.match_id),
    ["new2", "new1", "old4", "old3", "old2"],
  );
  assert.deepEqual(
    history[0].games.map((m) => m.match_id),
    [1, 2],
  );
});
it("does not invite a vote after its deadline, for a shared result or when closed", () => {
  const open = { ...row("a", []), vote_until: 100, closed: false };
  const history = [open, { ...open, closed: true }, { ...open, vote_until: 90 }, row("shared", [])];
  assert.deepEqual(activeVotes(history, 90), [open]);
  assert.deepEqual(activeVotes(history, 100), []);
});
it("preserves the difference between unmeasured, zero and partial pitch time", () => {
  assert.equal(fieldTime(null), "—");
  assert.equal(fieldTime(0), "0 с");
  assert.equal(fieldTime(400), "<1 с");
  assert.equal(fieldTime(59000), "59 с");
  assert.equal(fieldTime(60301), "1 мин");
  assert.equal(fieldTime(129400), "2 мин 9 с");
});
