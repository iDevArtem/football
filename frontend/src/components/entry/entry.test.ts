import assert from "node:assert/strict";
import { it } from "node:test";
import {
  canIntroduce,
  entryLink,
  finishGuide,
  guideSeen,
  isEntryPath,
  resumeText,
  sanitizeNextPath,
} from "./entry.ts";

it("keeps club and match invitations, filters and fragments when switching entry forms", () => {
  for (const target of [
    "/invite/share",
    "/cabinet/games/g1?invite=example%2Bvalue&day=1",
    "/venues/arena?day=2026-01-10&space=1#slots",
    "/?city=Кропивницкий&entry=example",
    "/training?tab=services&category=coaches",
    "/games/new",
  ]) {
    let next: string | null = target;
    for (const route of ["/register", "/login", "/reset-password", "/login"] as const) {
      const link = new URL(entryLink(route, next), "https://example.invalid");
      assert.equal(link.pathname, route);
      next = link.searchParams.get("next");
      assert.equal(sanitizeNextPath(next), target);
    }
    assert.ok(resumeText(target));
  }
});

it("keeps navigation internal and does not redirect between entry forms", () => {
  for (const value of [
    null,
    "",
    "//example.invalid",
    "https://example.invalid",
    "/\\other",
    "/\n/other",
    "/auth/../login?next=/",
    "/REGISTER/",
    "/verify-email?token=test",
    "/reset-password",
  ]) {
    assert.equal(sanitizeNextPath(value), "/");
    assert.equal(entryLink("/register", value), "/register");
  }
  assert.equal(sanitizeNextPath(" /cabinet/profile?tab=account "), "/cabinet/profile?tab=account");
  assert.equal(isEntryPath("/login/"), true);
  assert.equal(isEntryPath("/cabinet/profile"), false);
  assert.equal(resumeText("/cabinet/games/history"), "");
  assert.equal(resumeText("/"), "");
});

it("only offers the automatic tour on a plain field visit by an unrestricted player without a card", () => {
  const newPlayer = { limited: false, card: null };
  assert.equal(canIntroduce(newPlayer, ""), true);
  for (const search of ["entry=abc", "mode=demo", "city=Town", "game_id=g&invite=test"]) {
    assert.equal(canIntroduce(newPlayer, search), false);
  }
  assert.equal(canIntroduce(undefined, ""), false);
  assert.equal(canIntroduce({ ...newPlayer, limited: true }, ""), false);
  assert.equal(
    canIntroduce(
      {
        ...newPlayer,
        card: {
          alias: "Player",
          city: "Town",
          area: "",
          scope: "hidden",
          position: null,
          level: null,
          invites: false,
          alerts: false,
          call_alerts: false,
          photo: false,
          available: [],
          exceptions: [],
        },
      },
      "",
    ),
    false,
  );
});

it("remembers a dismissed guide per account, including the current tab when storage is blocked", (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const values = new Map<string, string>([["football_guide_v1:returning", "1"]]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  assert.equal(guideSeen("returning"), true);
  assert.equal(guideSeen("new"), false);
  finishGuide("new");
  assert.equal(values.get("football_guide_v1:new"), "1");
  assert.equal(guideSeen("another"), false);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new Error("blocked");
    },
  });
  assert.equal(guideSeen("private"), false);
  finishGuide("private");
  assert.equal(guideSeen("private"), true);
});
