import { it } from "node:test";
import assert from "node:assert/strict";
import { accountSection, loginOptions, maskedCard, formatCardInput, fieldCoordinates } from "./settings.ts";

it("routes old and new settings links independently of sports tabs", () => {
  for (const tab of ["account", "personal", "coach", "work", "notifications", "location"])
    assert.equal(accountSection(tab), tab);
  for (const tab of ["player", "rating", "awards", "skills", "constructor", "__proto__", null])
    assert.equal(accountSection(tab), null);
});

it("does not offer to unlink the only login or count a recovery address without a password", () => {
  const providers = { telegram: true, google: false, email: true, login: false, password: false };
  const email = "player@example.invalid";
  assert.deepEqual(loginOptions({ providers, email }), { isSoleLoginMethod: true, canUnlinkEmail: true });
  assert.equal(loginOptions({ providers: { ...providers, google: true } }).isSoleLoginMethod, false);
  assert.equal(loginOptions({ providers: { ...providers, password: true }, email }).isSoleLoginMethod, false);
  const passwordOnly = { ...providers, password: true, telegram: false };
  assert.equal(loginOptions({ providers: passwordOnly, email }).canUnlinkEmail, false);
  assert.equal(loginOptions({ providers: passwordOnly, email, username: "player" }).canUnlinkEmail, true);
  assert.equal(
    loginOptions({ providers: { ...providers, telegram: false }, email, username: "player" }).canUnlinkEmail,
    false,
  );
});

it("groups digits in the editor and only shows the last four in the summary", () => {
  const input = "0000 0000-0000 1234 567";
  assert.equal(formatCardInput(input), "0000 0000 0000 1234 567");
  assert.equal(maskedCard(input).replace(/\D/g, ""), "4567");
  for (const raw of ["", "1234", "xx"]) assert.doesNotMatch(maskedCard(raw), /\d/);
});

it("requires both home field coordinates, including zero and geographic boundaries", () => {
  for (const [lat, lng] of [
    ["", "0"],
    ["0", " "],
    ["a", "1"],
    ["90.01", "0"],
    ["1", "-181"],
    ["1", "Infinity"],
  ])
    assert.equal(fieldCoordinates(lat, lng), null);
  for (const [latitude, longitude] of [
    [0, 0],
    [-90, 180],
    [90, -180],
    [48.5079, 32.2623],
  ])
    assert.deepEqual(fieldCoordinates(String(latitude), String(longitude)), { latitude, longitude });
});
