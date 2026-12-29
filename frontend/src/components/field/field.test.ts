import assert from "node:assert/strict";
import { it } from "node:test";
import type { FieldEntry } from "../../types/community";
import { runToGroup } from "./arrivals.ts";
import { actionFrame, arrange, ballGroups, occupied, placePreview, rollBall, stepTeam, walk } from "./movement.ts";
import { callTime, callTitle, fieldPage, group, waiting } from "./players.ts";

function call(props: Partial<FieldEntry>) {
  return { id: "a", name: "Автор", places: 4, left: 4, ...props } as FieldEntry;
}

it("starts with the author and grows only when replies take a place", () => {
  const replies = ["pending", "accepted", "withdrawn", "joining", "joined", "rejected"].map(state => ({
    key: state, state, name: "Имя " + state,
  }));
  assert.deepEqual(group(call({ mine: true })).map(p => p.name), ["Вы"]);
  const squad = group(call({ mine: true, left: 1, replies }));
  assert.deepEqual(squad.map(p => p.name), ["Вы", "Имя accepted", "Имя joining", "Имя joined"]);
  assert.ok(squad.every(p => p.call === "a"));
});

it("uses generic players for undisclosed replies and identifies only my own accepted response", () => {
  assert.deepEqual(group(call({ left: 2, response: "pending" })).map(p => p.name),
    ["Автор", "Игрок 2", "Игрок 3"]);
  assert.deepEqual(group(call({ left: 2, response: "accepted" })).map(p => p.name),
    ["Автор", "Вы", "Игрок 3"]);
  assert.deepEqual(group(call({ mine: true, left: 2, replies: [] })).map(p => p.name),
    ["Вы", "Игрок 2", "Игрок 3"]);
});

it("keeps walking players and the ball inside portrait and landscape fields", () => {
  for (const [width, height] of [[300, 404], [785, 224], [1270, 561]]) {
    for (const sizes of [[1], [3, 2, 1, 4], [1, 2, 3, 4, 5, 6], [61]]) {
      const layout = arrange(sizes, width, height);
      assert.equal(layout.length, sizes.reduce((n, size) => n + size));
      const teams = ballGroups(sizes);
      for (let t = 0; t < 20; t += .125) {
        layout.forEach(({ size }, i) => {
          const { x, y } = walk(layout, i, t);
          assert.ok(x >= size / 2 && x <= width - size / 2);
          assert.ok(y >= size * .6 && y <= height - size * .6);
        });
        for (const team of teams) {
          const ball = stepTeam(layout, team, .125, new Set());
          assert.ok(ball.x > 0 && ball.x < width && ball.y > 0 && ball.y < height);
        }
      }
    }
  }
});

it("walks around the pitch alone, pausing to kick and catching up after each touch", () => {
  for (const [w, h] of [[620, 380], [300, 530]]) {
    const layout = arrange([1], w, h);
    const [home] = layout;
    const [team] = ballGroups([1]);
    const free = new Set<number>();
    const seen = new Set<string>();
    let last = stepTeam(layout, team, 0, free);
    let kicks = 0;
    for (let n = 0; n < home.route.duration * 60; n++) {
      const ball = stepTeam(layout, team, 1 / 60, free);
      const player = ball.poses[0];
      const dx = player.x - last.poses[0].x;
      const dy = player.y - last.poses[0].y;
      const speed = Math.hypot(dx, dy) / home.size * 60;
      assert.ok(speed < .6);
      assert.ok(Math.hypot(ball.x - last.x, ball.y - last.y) < home.size * .04);
      if (player.pivot) {
        assert.ok(player.frame >= 36 && player.frame < 72);
        assert.deepEqual([ball.x, ball.y], [last.x, last.y]);
        assert.ok(Math.abs(Math.hypot(player.x - ball.x, player.y + home.size * .39 - ball.y) / home.size - .21) < 1e-6);
      } else if (player.frame >= 88 && player.frame < 120) seen.add("rest");
      else if (player.frame >= 72) {
        assert.ok((player.frame >= 120 && player.frame < 128) || (player.frame >= 144 && player.frame < 160));
        if (ball.kick === 0 && last.kick < 0) kicks++;
        assert.equal(speed, 0);
      } else {
        assert.ok(player.frame >= 36);
        if (speed > .01) {
          const direction = Math.abs(dy) > Math.abs(dx) * .9 ? (dy > 0 ? "down" : "up") : dx > 0 ? "right" : "left";
          seen.add(direction);
          assert.equal(player.facing, Math.sign(dx));
          assert.equal(Math.floor(player.frame / 12), direction === "up" ? 5 : direction === "down" ? 4 : 3);
        }
      }
      last = ball;
    }
    assert.ok(kicks >= 5);
    assert.deepEqual(seen, new Set(["rest", "left", "right", "up", "down"]));
  }
});

it("plants the passer through wind-up, contact and recovery", () => {
  const layout = arrange([1, 2], 860, 420);
  const team = ballGroups([1, 2])[1];
  const free = new Set<number>();
  let time = 0;
  function at(target: number) {
    while (time + .01 < target) {
      stepTeam(layout, team, .01, free);
      time += .01;
    }
    const frame = stepTeam(layout, team, target - time, free);
    time = target;
    return frame;
  }
  for (const player of [1, 2]) {
    const release = player * team.turn - 1.15;
    const before = at(release - .2);
    const contact = at(release + .001);
    const after = at(release + .25);
    const i = player - 1;
    assert.equal(before.lift, 0);
    assert.ok(before.poses[i].frame >= 72 && before.poses[i].frame < 81);
    assert.equal(contact.poses[i].frame, 81);
    assert.equal(contact.kick, player);
    assert.ok(after.poses[i].frame > 81 && after.poses[i].frame < 88 && after.lift > 0);
    assert.equal(before.poses[i].x, after.poses[i].x);
    assert.equal(before.poses[i].y, after.poses[i].y);
    const recovered = at(release + .5).poses[i].frame;
    assert.ok(recovered < 72 || recovered >= 88);
    if (player === 1) {
      // Keep the return option unavailable until the trap so the second
      // player also takes a full swing instead of playing first time.
      free.add(1);
      at(team.turn - .005);
      free.clear();
    }
  }
});

it("passes to each moving player without jumping at the handover", () => {
  const layout = arrange([3, 1, 2], 660, 420);
  const teams = ballGroups([3, 1, 2]);
  const kicks = teams.map(() => new Set<number>());
  const free = new Set<number>();
  teams.forEach((team, i) => {
    for (let t = 0; t < 20; t += .05) {
      const frame = stepTeam(layout, team, .04999, free);
      if (frame.kick >= 0) kicks[i].add(frame.kick);
      const next = stepTeam(layout, team, .00001, free);
      assert.ok(Math.hypot(next.x - frame.x, next.y - frame.y) < .02);
    }
  });
  assert.deepEqual(kicks.map(set => [...set]), [[0, 1, 2], [3], [4, 5]]);
});

it("keeps a busy player planted, skips them in passes and resumes the same stride", () => {
  for (const count of [1, 3]) {
    const layout = arrange([count], 780, 510);
    const [team] = ballGroups([count]);
    const i = count === 1 ? 0 : 1;
    const free = new Set<number>();
    const busy = new Set([i]);
    const before = stepTeam(layout, team, .98, free);
    const held = before.poses[i];
    const kicks = new Set<number>();
    for (let tick = 0; tick < 420; tick++) {
      const ball = stepTeam(layout, team, 1 / 60, busy);
      assert.equal(ball.poses[i].frame, 88);
      assert.equal(ball.poses[i].x, held.x);
      assert.equal(ball.poses[i].y, held.y);
      if (ball.kick >= 0) kicks.add(ball.kick);
      if (count === 1) assert.deepEqual([ball.x, ball.y], [before.x, before.y]);
    }
    assert.deepEqual([...kicks], count === 1 ? [] : [0, 2]);
    const next = stepTeam(layout, team, 1 / 60, free).poses[i];
    assert.deepEqual(next, walk(layout, i, .73 * i + .98 + 1 / 60));
    assert.ok(Math.hypot(next.x - held.x, next.y - held.y) < layout[i].size * .025);
  }
});

it("freezes the support foot when a gesture starts during a pass", () => {
  for (const i of [0, 1]) {
    const layout = arrange([3], 780, 510);
    const [team] = ballGroups([3]);
    const free = new Set<number>();
    const busy = new Set([i]);
    const at = i === 0 ? 1.8 : 2.1;
    while (team.elapsed < at) stepTeam(layout, team, 1 / 60, free);
    const held = stepTeam(layout, team, 0, free).poses[i];
    for (let n = 0; n < 90; n++) {
      const p = stepTeam(layout, team, 1 / 60, busy).poses[i];
      assert.deepEqual([p.x, p.y], [held.x, held.y]);
    }
    const p = stepTeam(layout, team, 1 / 60, free).poses[i];
    assert.ok(Math.hypot(p.x - held.x, p.y - held.y) < layout[i].size * .04);
  }
});

it("uses distance and direction for rolling, with no spin at rest", () => {
  const spin = { phase: 0, row: 0 };
  const quarter = Math.PI * 18 / 4;
  assert.equal(rollBall(spin, quarter, 0, 18), 8);
  assert.equal(rollBall(spin, 0, 0, 18), 8);
  assert.equal(rollBall(spin, -quarter, 0, 18), 0);
  assert.equal(rollBall(spin, 0, quarter, 18), 4 * 32 + 8);
  assert.equal(rollBall(spin, 0, -quarter, 18), 4 * 32);
});

it("keeps the complete call on its author for a single expandable preview", () => {
  const description = "Кто с нами? ".repeat(23);
  const runners = group(call({ description, left: 2 }));
  assert.deepEqual(runners.map(p => p.description), [description, undefined, undefined]);
  assert.equal(runners[0].title, description.trim());
});

it("shows the author's invitation over the player for any call intent", () => {
  const description = "Го футбол пятница 21:00?!";
  const row = call({ direction: "offer", intent: "play", description });
  assert.equal(group(row)[0].title, description);
  assert.equal(group({ ...row, intent: "keeper", direction: "seek" })[0].title, description);
  assert.equal(group({ ...row, description: " " })[0].title, "Давайте сыграем!");
});

it("leaves enough space to center a solo invitation through both turns", () => {
  for (const [width, height] of [[1235, 509], [299, 590]]) {
    const layout = arrange([1], width, height);
    const { preview, reachX } = layout[0];
    assert.ok(preview.multiline);
    assert.ok(preview.left >= preview.width / 2 && preview.right >= preview.width / 2);
    assert.ok(reachX > width * .15);
    for (const t of [0, 1, 3, 7, 9]) {
      const { x } = walk(layout, 0, t);
      assert.ok(x >= preview.width / 2 && x <= width - preview.width / 2);
    }
  }
});

it("flips the invitation around the author, including a return from beyond the layout area", () => {
  const [home] = arrange([1], 275, 534);
  for (const [x, y, side] of [[130, -12, "below"], [130, 45, "below"], [130, 521, "above"],
    [-4, 234, "right"], [265, 290, "left"], [130, 200, "above"]] as const) {
    const bubble = placePreview(home, x, y, 100, 49, 275, 534);
    assert.equal(bubble.side, side);
    assert.ok(bubble.left >= 0 && bubble.right <= 275 && bubble.top >= 0 && bubble.bottom <= 534);
  }
  for (let y = -10; y < 535; y++) {
    const box = placePreview(home, 130, y, 105, 76, 275, 534);
    assert.ok(box.bottom <= y - home.size / 2 || box.top >= y + home.size / 2);
    assert.equal((box.left + box.right) / 2, 130);
    assert.equal(Math.min(Math.abs(box.bottom - y), Math.abs(box.top - y)),
      home.size / 2 + (box.side === "below" ? 14 : 10));
  }
  const above = placePreview(home, 135, 120, 105, 76, 275, 534);
  assert.equal(placePreview(home, 135, 120, 105, 76, 275, 534, [above]).side, "below");
  const visitor = { left: 170, right: 190, top: 30, bottom: 68 };
  const shifted = placePreview(home, 135, 120, 105, 76, 275, 534, [visitor]);
  assert.equal(shifted.side, "above");
  assert.ok(shifted.left < 135 && shifted.right > 135 && shifted.right < visitor.left);
  const lower = { left: 65, right: 170, top: 112, bottom: 162 };
  const beside = placePreview(home, 20, 90, 95, 66, 275, 534, [lower]);
  assert.equal(beside.side, "right");
  assert.ok(beside.top < 90 && beside.bottom > 90 && beside.bottom < lower.top);
});

it("keeps the dive visible when every invitation position has an obstacle", () => {
  const [home] = arrange([1], 275, 534);
  const keeper = { left: 102, right: 156, top: 10, bottom: 59, keeper: true };
  const crowded = { left: 0, right: 275, top: 190, bottom: 240 };
  const label = placePreview(home, 135, 120, 130, 76, 275, 534, [keeper, crowded]);
  assert.equal(label.side, "below");
});

it("keeps moving previews on the pitch and clear of each other", () => {
  for (const [width, height] of [[243, 396], [300, 404], [360, 643], [688, 194], [1270, 561]]) {
    for (const sizes of [[1], [3, 2, 1, 4], [15, 12, 3, 1, 1, 1], [1, 1, 1, 1, 1, 61]]) {
      const layout = arrange(sizes, width, height);
      for (let t = 0; t < 16; t += .25) {
        const labels = layout.flatMap(({ preview }, index) => {
          if (!preview) return [];
          const { x, y } = walk(layout, index, t);
          const h = preview.multiline ? 88 : preview.compact ? 24 : 38;
          return [placePreview(layout[index], x, y, preview.width, h, width, height)];
        });
        assert.equal(labels.length, sizes.length);
        labels.forEach((a, i) => {
          assert.ok(a.left >= 0 && a.right <= width && a.top >= 0 && a.bottom <= height);
          for (const b of labels.slice(i + 1)) {
            assert.ok(a.left >= b.right || b.left >= a.right || a.top >= b.bottom || b.top >= a.bottom);
          }
        });
      }
    }
  }
});

it("moves an accepted reply from its seat without counting the bench in the group", () => {
  const reply = { key: "r7", name: "Иван", state: "pending" };
  const row = call({ mine: true, replies: [reply] });
  const [seat] = waiting(row);
  assert.equal(seat.name, "Иван");
  assert.deepEqual(group(row).map(p => p.name), ["Вы"]);
  const accepted = { ...row, left: 3, replies: [{ ...reply, state: "accepted" }] };
  assert.deepEqual(waiting(accepted), []);
  assert.equal(group(accepted)[1].key, seat.key);
});

it("shows only my pending seat and keeps anonymous players stable when I join", () => {
  const row = call({ response: "pending", left: 3 });
  const [seat] = waiting(row);
  const joined = group({ ...row, response: "accepted", left: 2 });
  assert.equal(joined[1].key, seat.key);
  assert.equal(joined[2].key, group(row)[1].key);
  assert.deepEqual(waiting(call({})), []);
});

it("keeps the last two calls accessible across paging, rotation and a reordered feed", () => {
  const rows = Array.from({ length: 6 }, (_, i) => call({ id: String(i) }));
  assert.deepEqual(fieldPage(rows, true), { start: 0, visible: rows.slice(0, 4), remaining: 2 });
  assert.deepEqual(fieldPage(rows, true, "5"), { start: 4, visible: rows.slice(4), remaining: 4 });
  assert.deepEqual(fieldPage(rows, false, "5"), { start: 0, visible: rows, remaining: 0 });
  assert.equal(fieldPage(rows.slice().reverse(), true, "5").start, 0);
  assert.equal(fieldPage(rows.slice(0, 4), true, "5").remaining, 0);
  assert.equal(fieldPage([], true, "5").visible.length, 0);
});

it("uses a short invitation or the call intent, without changing the message", () => {
  const row = call({ intent: "keeper", direction: "seek", description: "Играем час. Перчатки дадим." });
  assert.equal(callTitle(row), "Ищем вратаря");
  assert.equal(group(row)[0].description, row.description);
  assert.equal(callTitle(call({ intent: "players", description: "Кто на игру? Встречаемся вечером." })), "Кто на игру?");
  assert.equal(callTitle(call({ intent: "players", places: 1, description: "Играем завтра на нашей площадке" })), "Ищем игрока");
});

it("labels both days for a night game across a month boundary", () => {
  const start = +new Date(2026, 11, 31, 23, 30);
  const end = +new Date(2027, 0, 1, 0, 30);
  assert.equal(callTime(start, end, start), "Сегодня, 23:30–Завтра, 00:30");
  assert.equal(callTime(end, undefined, start), "Завтра, 00:30");
  assert.equal(callTime(end, end + 3600000, end), "Сегодня, 00:30–01:30");
});

it("keeps the entire group in the close-up without duplicate bubbles", () => {
  for (const [w,h] of [[219,148],[320,230],[805,520]]) {
    for (const count of [1,2,3,4,5,12,61]) {
      const layout = arrange([count], w, h, true);
      assert.equal(layout.length, count);
      for (let t = 0; t < 16; t += .2) layout.forEach(({size, preview}, i) => {
        assert.equal(preview, undefined);
        const {x, y} = walk(layout, i, t);
        assert.ok(x >= size / 2 && x <= w - size / 2);
        assert.ok(y >= size / 2 && y <= h - size / 2);
      });
    }
  }
});

it("skips both the run and the greeting when motion is reduced", () => {
  const actor = {
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 32, height: 32 }),
    animate: () => assert.fail("unexpected player motion"),
    querySelector: () => ({ animate: () => assert.fail("unexpected greeting") }),
  };
  runToGroup(actor as unknown as HTMLElement, { x: 90, y: 60 }, true, true);
});

it("uses fixed-foot poses while writing or waving and runs in the arrival direction first", () => {
  const data = { speaking: "false" };
  assert.equal(occupied(data), false);
  for (const action of [{ typing: "true" }, { greeting: "true" }, { speaking: "true", reaction: "👋" }]) {
    assert.ok(occupied(action));
    const first = action.typing ? 96 : 100;
    const frames = new Set(Array.from({ length: 60 }, (_, n) => actionFrame(action, n / 60, 88)));
    assert.deepEqual([...frames], [first, first + 1, first + 2, first + 3]);
  }
  assert.equal(actionFrame({ running: "up", greeting: "true" }, 0, 88), 24);
  assert.equal(actionFrame({ running: "down", greeting: "true" }, 0, 88), 12);
  assert.equal(actionFrame(data, 0, 42), 42);
});

it("interrupts a shot for speech without losing the ball or restarting the group", () => {
  const layout = arrange([2], 850, 480);
  const [team] = ballGroups([2]);
  const free = new Set<number>();
  const busy = new Set([0]);
  for (let n = 0; n < 60; n++) stepTeam(layout, team, 1 / 60, free);
  const start = stepTeam(layout, team, 0, free);
  assert.ok(start.poses[0].frame >= 72 && start.poses[0].frame < 81);
  for (let n = 0; n < 90; n++) {
    const ball = stepTeam(layout, team, 1 / 30, busy);
    assert.equal(ball.kick, -1);
    assert.deepEqual([ball.x, ball.y], [start.x, start.y]);
    assert.equal(ball.poses[0].frame, 88);
  }
  assert.deepEqual(stepTeam(layout, team, 0, free).poses[0], start.poses[0]);
  for (let n = 0; n < 16; n++) stepTeam(layout, team, 1 / 60, free);
  assert.equal(stepTeam(layout, team, 0, free).kick, 0);
});

it("waits in profile and with the back to the camera, and uses a slower short swing for light touches", () => {
  const layout = arrange([1], 320, 520);
  const { legs } = layout[0].route;
  const idle = legs.map(leg => walk(layout, 0, leg.start + .06));
  assert.ok(idle.some(p => p.frame >= 104 && p.frame < 112));
  assert.ok(idle.some(p => p.frame >= 112 && p.frame < 120));
  const touch = legs[0].rest - .28;
  const sample = (at: number) => walk(layout, 0, touch + at);
  const a = sample(-.19);
  const b = sample(.01);
  const c = sample(.21);
  assert.deepEqual([a.frame, b.frame, c.frame], [122, 124, 126]);
  assert.equal(a.x, c.x);
  assert.equal(a.y, c.y);
  assert.ok(b.contact);
});
