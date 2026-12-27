import assert from "node:assert/strict";
import { it } from "node:test";
import type { Call } from "../../types/community";
import { runToGroup } from "./arrivals.ts";
import { arrange, ballGroups, playBall, walk } from "./movement.ts";
import { callTime, callTitle, fieldPage, group, waiting } from "./players.ts";

function call(props: Partial<Call>) {
  return { id: "a", name: "Автор", places: 4, left: 4, ...props } as Call;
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
      for (let t = 0; t < 20; t += .125) {
        layout.forEach(({ size }, i) => {
          const { x, y } = walk(layout, i, t);
          assert.ok(x >= size / 2 && x <= width - size / 2);
          assert.ok(y >= size * .6 && y <= height - size * .6);
        });
        for (const team of ballGroups(sizes)) {
          const ball = playBall(layout, t, team);
          assert.ok(ball.x > 0 && ball.x < width && ball.y > 0 && ball.y < height);
        }
      }
    }
  }
});

it("dribbles through both turns, changing sides only in the front-facing pose", () => {
  const layout = arrange([1], 620, 380);
  const [team] = ballGroups([1]);
  const frames = new Set<number>();
  let turns = 0;
  let last = walk(layout, 0, 0);
  let previousBall = playBall(layout, 0, team);
  for (let n = 1; n <= 720; n++) {
    const player = walk(layout, 0, n / 60);
    const ball = playBall(layout, n / 60, team);
    frames.add(player.frame);
    if (player.facing !== last.facing) {
      turns++;
      assert.equal(last.frame, 31);
      assert.equal(player.frame, 31);
    }
    assert.ok((ball.x - player.x) * player.facing >= 0);
    assert.ok(Math.hypot(ball.x - previousBall.x, ball.y - previousBall.y) < layout[0].size * .04);
    last = player;
    previousBall = ball;
  }
  assert.ok(turns >= 2);
  assert.deepEqual([...frames].sort((a, b) => a - b), Array.from({ length: 32 }, (_, i) => i));
});

it("times the swing, ball release and recovery to the passer's own turn", () => {
  const layout = arrange([1, 2], 860, 420);
  const team = ballGroups([1, 2])[1];
  const start = 3;
  for (const player of [1, 2]) {
    const release = start + player * team.turn - 1.15;
    const before = playBall(layout, release - .2, team, start);
    const contact = playBall(layout, release + .001, team, start);
    const after = playBall(layout, release + .25, team, start);
    assert.equal(before.lift, 0);
    assert.ok(before.strike.player === player && before.strike.frame < 41);
    assert.deepEqual(contact.strike, { player, frame: 41 });
    assert.equal(contact.kick, player);
    assert.ok(after.strike.frame > 41 && after.lift > 0);
    assert.equal(playBall(layout, release + .5, team, start).strike, undefined);
  }
});

it("passes to each moving player without jumping at the handover", () => {
  const layout = arrange([3, 1, 2], 660, 420);
  const teams = ballGroups([3, 1, 2]);
  const kicks = teams.map(() => new Set<number>());
  teams.forEach((team, i) => {
    const start = i * 4.3;
    for (let t = start; t < start + 20; t += .05) {
      const frame = playBall(layout, t, team, start);
      if (frame.kick >= 0) kicks[i].add(frame.kick);
      const next = playBall(layout, t + .00001, team, start);
      assert.ok(Math.hypot(next.x - frame.x, next.y - frame.y) < .02);
    }
  });
  assert.deepEqual(kicks.map(set => [...set]), [[0, 1, 2], [3], [4, 5]]);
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

it("keeps moving previews on the pitch and clear of each other", () => {
  for (const [width, height] of [[243, 396], [300, 404], [360, 643], [688, 194], [1270, 561]]) {
    for (const sizes of [[1], [3, 2, 1, 4], [15, 12, 3, 1, 1, 1], [1, 1, 1, 1, 1, 61]]) {
      const layout = arrange(sizes, width, height);
      for (let t = 0; t < 16; t += .25) {
        const labels = layout.flatMap(({ preview, size }, index) => {
          if (!preview) return [];
          const { x, y } = walk(layout, index, t);
          const anchor = Math.max(preview.width - preview.right, Math.min(preview.width / 2, preview.left));
          const left = x - anchor;
          const bottom = y - size * .56 - 9;
          const height = preview.multiline ? 88 : preview.compact ? 24 : 38;
          return [{ left, right: left + preview.width, bottom, top: bottom - height }];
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
