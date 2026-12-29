import assert from "node:assert/strict";
import { test } from "node:test";
import { telegramStartPath } from "./telegramLinks.ts";

const id = "0123456789abcdef01234567";
const home = new URL("https://app.test/");

test("personal notifications open the relevant section from the Mini App entry points", () => {
  assert.equal(telegramStartPath("community", home), "/cabinet/community");
  assert.equal(telegramStartPath("training_work", home), "/training?tab=mine&work=1");
  assert.equal(telegramStartPath("training_mine", new URL("/app", home)), "/training?tab=mine");
  assert.equal(telegramStartPath(`rental_${id}`, home), `/venues/${id}?tab=bookings&player=1`);
  assert.equal(telegramStartPath(`venue_work_${id}`, home), `/venues/${id}?tab=bookings&work=1`);
  assert.equal(telegramStartPath(`bookings_${id}`, home), `/venues/${id}?tab=bookings`);
});

test("game links still support invitations and direct game details", () => {
  assert.equal(telegramStartPath(`game_${id}`, home), `/cabinet/games/${id}`);
  assert.equal(telegramStartPath(`game_${id}_a-1_B`, home), `/cabinet/games/${id}?invite=a-1_B`);
});

test("a restored start parameter never overrides a specific route or invitation", () => {
  for (const path of ["/cabinet/profile", "/training?tab=mine", "/?game_id=42&invite=new"]) {
    assert.equal(telegramStartPath("community", new URL(path, home)), null);
  }
});

test("ignores arbitrary URLs, malformed identifiers and unknown commands", () => {
  for (const value of ["", "//app.test", "/login", "unknown", "bookings_abc", `bookings_${id}/other`, `game_${id}_`]) {
    assert.equal(telegramStartPath(value, home), null);
  }
});
