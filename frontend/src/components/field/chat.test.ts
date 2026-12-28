import assert from "node:assert/strict";
import { it } from "node:test";
import { chatAppearance, chatInterval, demoChat, placeSpeech, reactions, speechFor, type Speech } from "./chat.ts";
import { fieldCity, group } from "./players.ts";
import { demoCall } from "./demo.ts";

it("backs off the preview on an empty field without slowing active groups or an open chat", () => {
  const idle = chatInterval(false, 0);
  assert.ok(idle < 7000, "preview must poll within the server's seven-second speech window");
  assert.equal(idle, 5000);
  assert.equal(chatInterval(false, 1), 3000);
  assert.equal(chatInterval(true, 0), 2000);
});

it("prefers a linked or chosen city, then the player profile, then the pilot city", () => {
  assert.equal(fieldCity(" Львов ", "Одесса", "Киев", "Харьков"), "Львов");
  assert.equal(fieldCity(null, "Одесса", "Киев", "Харьков"), "Одесса");
  assert.equal(fieldCity("", "", " Киев ", "Харьков"), "Киев");
  assert.equal(fieldCity(null, "", null, "Харьков"), "Харьков");
  assert.equal(fieldCity(null, "", "  "), "Кропивницкий");
});

const message: Speech = { id: "one", name: "Макс", text: "Играем?", mine: false, at: 0, until: 5000 };

it("shows at most the last three live bubbles using server time remaining, preserving the transcript", () => {
  const items = [undefined, 0, 1, 300, 1500, 5600, -10].map((remaining, i) => ({
    ...message,
    id: String(i),
    at: 1234567,
    remaining,
  }));
  const live = speechFor({ items }, 100);
  assert.deepEqual(
    live.map(({ id, until }) => [id, until]),
    [
      ["3", 400],
      ["4", 1600],
      ["5", 5700],
    ],
  );
  assert.equal(items.length, 7);
});

it("uses only visible keys, never a matching alias or a hidden group, to identify a player", () => {
  const actors = group(demoCall("blue", "Вы", "Парк", "Матч", 19, 3, ["Макс", "Макс"]));
  const { speaking, sideline } = placeSpeech(actors, [
    { ...message, anchors: ["red", "blue-1"] },
    { ...message, id: "two", anchors: ["other"] },
  ]);
  assert.deepEqual([...speaking.keys()], ["blue-1"]);
  assert.deepEqual(
    sideline.map((m) => m.id),
    ["two"],
  );
});

it("alternates neighbouring speakers without delaying a different group", () => {
  const players = [
    ...group(demoCall("a", "Вы", "Парк", "Матч", 19, 3, ["Макс"])),
    ...group(demoCall("b", "Катя", "Центр", "Матч", 19, 3)),
  ];
  const speech = [
    { ...message, anchors: ["a-0"] },
    { ...message, id: "two", anchors: ["b"] },
    { ...message, id: "three", mine: true },
  ];
  assert.deepEqual([...placeSpeech(players, speech, 0).speaking.keys()], ["a", "b"]);
  assert.deepEqual([...placeSpeech(players, speech, 1).speaking.keys()], ["a-0", "b"]);
  assert.equal(placeSpeech(players, []).queue, "");
});

it("finds my accepted place once even with multiple groups and keeps me on the empty pitch", () => {
  const other = demoCall("b", "Катя", "Парк", "Матч", 19, 4, ["Игрок"]);
  const mine = [{ ...message, mine: true, reaction: "👋" as const, text: null }];
  const actors = group({ ...other, response: "accepted" });
  assert.deepEqual([...placeSpeech(actors, mine).speaking.keys()], ["b-me"]);
  assert.deepEqual([...placeSpeech(group(), mine).speaking.keys()], ["preview"]);
  assert.deepEqual(placeSpeech(group(other), mine).sideline, mine);
});

it("keeps the same free character across messages and offers all five gestures in the local demo", () => {
  assert.deepEqual(Object.keys(reactions), ["👋", "👍", "⚽", "😂", "❤️"]);
  const items = demoChat(300000);
  assert.deepEqual(chatAppearance(items[1]), chatAppearance(items[3]));
  const count = items.length;
  items.push(message);
  assert.equal(demoChat(300000).length, count);
});
