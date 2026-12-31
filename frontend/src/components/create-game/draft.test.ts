import { gameTerms, noPlaces, isFreeGame } from "../game/lobby.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import type { ClubDetail, FieldLimits, GameSummary, User } from "../../types/domain";
import type { Booking, Summary } from "../../types/venues";
import { gameStepError, validateCreateGameForm } from "../../utils/createGame.ts";
import {
  capacityValues,
  catalogField,
  changeFormat,
  chooseField,
  repeatConditions, editConditions,
  creationRequest,
  endLabel,
  gameRental,
  matchesRental,
  restorePreferences,
  gamePreferences,
  newDraft,
  organizerDefaults,
  type Draft,
} from "./draft.ts";

const limits = {
  min_players: 2,
  max_players: 60,
  min_teams: 2,
  max_teams: 10,
  min_players_per_team: 2,
  max_players_per_team: 15,
  min_hourly_rate: 0,
  max_hourly_rate: 100000,
  min_duration_minutes: 15,
  max_duration_minutes: 480,
  min_friends_hours: 0,
  max_friends_hours: 168,
  max_game_title_length: 120,
  max_city_length: 100,
  max_location_title_length: 120,
} as FieldLimits;
const user = { city: "Киев", default_location: { title: "Парк", latitude: 50, longitude: 30 } } as User;
const club = {
  id: "club",
  city: "Одесса",
  visibility: "public",
  default_max_players: 12,
  default_duration_minutes: 60,
  default_hourly_rate: 0,
  default_location: { title: "Арена" },
} as ClubDetail;
const item = {
  id: "1",
  venue: { name: "Комплекс", address: "ул. Парковая", city: "Одесса", lat: 46, lng: 30 },
  spaces: { a: { name: "Поле 2", surface: "Газон", lights: true, rate: 75000 } },
} as Summary;
const start = new Date(2030, 5, 10, 23, 30).getTime();
const now = start - 3600000;
const slot = {
  id: "booking-a",
  revision: 7,
  space: "a",
  mine: true,
  state: "confirmed",
  start,
  end: start + 90 * 60000,
  amount: 150001,
} as Booking;
const valid = { ...newDraft(user, limits), date: "2030-06-10", time: "23:30" };
function payload(d: Draft) {
  const result = validateCreateGameForm(d, limits, now);
  assert.ok(result.ok);
  return result.payload;
}

it("reuses a request key only for the same submitted draft in this form", () => {
  const keys = new Map<string, string>();
  const game = payload(valid);
  const first = creationRequest(game, keys);
  assert.match(first.creation_key, /^[a-f0-9]{32}$/);
  assert.notEqual(creationRequest({ ...game, title: "Другая игра" }, keys).creation_key, first.creation_key);
  assert.deepEqual(creationRequest({ ...game }, keys), first);
  assert.notEqual(creationRequest(game, new Map()).creation_key, first.creation_key);
});

it("switches between personal and club settings, preserving zero rent and clearing the previous field", () => {
  const selected = { ...valid, ...chooseField(catalogField(item, item.spaces.a)) };
  const team = { ...selected, ...organizerDefaults(user, limits, club) };
  assert.equal(team.field, undefined);
  const game = payload(team);
  assert.deepEqual(
    [
      game.club_id,
      game.city,
      game.location,
      game.is_public,
      game.hourly_rate,
      game.duration_minutes,
      game.max_players,
    ],
    ["club", undefined, club.default_location, true, 0, 60, 12],
  );
  const own = payload({ ...team, ...organizerDefaults(user, limits) });
  assert.deepEqual(
    [
      own.club_id,
      own.city,
      own.location,
      own.is_public,
      own.hourly_rate,
      own.duration_minutes,
      own.max_players,
    ],
    [undefined, "Киев", user.default_location, false, 0, 90, 10],
  );
});

it("shows a coordinate-only home field in the personal draft and preserves zero", () => {
  const location = { title: "", address: "", latitude: 0, longitude: 32.2 };
  const own = organizerDefaults({ ...user, default_location: location }, limits);
  assert.equal(own.venue, "0, 32.2");
  assert.deepEqual(payload({ ...valid, ...own }).location, location);
});

it("keeps the coordinates of a selected field and drops them for a manual title", () => {
  const chosen = { ...valid, ...chooseField(catalogField(item, item.spaces.a)) };
  const game = payload(chosen);
  assert.equal(game.hourly_rate, 750);
  assert.equal(game.city, "Одесса");
  assert.deepEqual(game.location, {
    title: "Комплекс · Поле 2",
    address: "ул. Парковая",
    latitude: 46,
    longitude: 30,
  });
  assert.deepEqual(payload({ ...chosen, venue: "Другое поле" }).location, {
    title: "Другое поле",
    address: "",
  });
  const address = "а".repeat(160);
  assert.deepEqual(payload({ ...valid, venue: address, baseDefaultLocation: { address } }).location, {
    address,
  });
  assert.ok(gameStepError("place", { ...chosen, venue: address }, limits, now));
});

it("uses the booked interval and effective rate instead of the list price", () => {
  const r = gameRental(item, slot, now);
  assert.equal(r.bookingId, "booking-a");
  assert.equal(r.revision, 7);
  assert.ok(r);
  assert.equal(r.rate, 1000);
  const d = newDraft(user, limits, undefined, r);
  assert.deepEqual(d, { ...valid, ...chooseField(r, r) });
  assert.equal(endLabel(d), "01:00 на следующий день");
  const game = payload(d);
  assert.equal(game.start_at, new Date(start).toISOString());
  assert.equal(game.duration_minutes, 90);
  assert.ok(matchesRental(r, game.start_at, game.duration_minutes));
  assert.ok(matchesRental(r, d.date + "T" + d.time, 90));
  assert.equal(matchesRental(r, game.start_at, 60), false);
  assert.equal(matchesRental(r, d.date + "T23:00", 90), false);
});

it("offers only future confirmed unlinked personal bookings of supported length", () => {
  for (const changes of [
    { space: "missing" },
    { mine: false },
    { state: "held" },
    { game: "g" },
    { end: start + 14 * 60000 },
    { end: start + 481 * 60000 },
  ]) {
    assert.equal(gameRental(item, { ...slot, ...changes }, now), undefined);
  }
  assert.equal(gameRental(item, slot, start), undefined);
  assert.equal(gameRental(item, { ...slot, end: start + 480 * 60000, amount: 0 }, now)?.rate, 0);
});

it("updates capacity when the format is valid, leaving a separate cap editable", () => {
  assert.equal(changeFormat("3", "6", limits).maxPlayers, "18");
  assert.equal(changeFormat("10", "11", limits).maxPlayers, "60");
  assert.equal(changeFormat("", "6", limits).maxPlayers, undefined);
  assert.equal(payload({ ...valid, ...changeFormat("2", "5", limits), maxPlayers: "9" }).max_players, 9);
});

it("checks only the current step until submit, then rechecks kickoff and invalid local dates", () => {
  const d = { ...valid, hourlyRate: "" };
  assert.equal(gameStepError("schedule", d, limits, now), undefined);
  assert.ok(gameStepError("terms", d, limits, now));
  assert.ok(gameStepError("terms", { ...valid, friendsOpenAfterHours: "" }, limits, now));
  assert.ok(gameStepError("schedule", { ...valid, date: "2031-02-29" }, limits, now));
  assert.ok(gameStepError("schedule", { ...valid, time: "24:00" }, limits, now));
  assert.ok(gameStepError("organizer", { ...valid, title: " " }, limits, now));
  assert.equal(validateCreateGameForm(valid, limits, start).ok, false);
});

it("restores valid personal settings without overriding access, rate or a rental interval", () => {
  const saved = { ...gamePreferences(valid), durationMinutes: "60", isPublic: true, hourlyRate: "0" };
  assert.deepEqual(restorePreferences(valid, limits, saved), { ...valid, durationMinutes: "60" });
  const booked = newDraft(user, limits, undefined, gameRental(item, slot, now));
  assert.equal(restorePreferences(booked, limits, saved).durationMinutes, "90");
  assert.equal(restorePreferences(valid, limits, { ...saved, teamsCount:"999" }), valid);
});

it("sends an explicit pending venue and flexible cap without a stale training program", () => {
  const quick: Draft = { ...valid, kind: "practice", flexible: true, venue: "", program: " Удары " };
  const body = payload(quick);
  assert.equal(body.kind, "practice");
  assert.equal(payload({ ...quick, teamsCount: "", playersPerTeam: "" }).teams_count, body.teams_count);
  assert.equal(body.program, "Удары");
  assert.equal(body.max_players, 60);
  assert.equal(body.location_pending, true);
  assert.equal(body.location, undefined);
  assert.equal(body.flexible_capacity, true);
  assert.equal(payload({ ...quick, kind: "pickup" }).program, undefined);
  assert.equal(payload({ ...quick, flexible: false }).max_players, Number(valid.maxPlayers));
});

it("keeps play simple, separates minimum from capacity and only sends relevant options", () => {
  const simple = payload({ ...valid, coach: "Миша", paymentTiming: "before", targetPlayers: "6" });
  assert.equal(simple.team_format, false);
  assert.equal(simple.payment_timing, undefined);
  assert.equal(simple.coach, undefined);
  assert.equal(simple.target_players, 6);
  assert.equal(simple.max_players, 10);
  assert.equal(payload({ ...valid, teamFormat: true }).team_format, true);
  assert.ok(gameStepError("format", { ...valid, targetPlayers: "11" }, limits));
  const session = payload({ ...valid, teamFormat: true, kind: "training", coach: " Миша ",
    program: "Пенальти", flexible: true, hourlyRate: "300", paymentTiming: "before" });
  assert.equal(session.team_format, false);
  const single = { ...valid, maxPlayers: "1", targetPlayers: "1" };
  assert.ok(gameStepError("format", single, limits));
  assert.equal(payload({ ...single, kind: "training", coach: "Олег" }).max_players, 1);
  assert.equal(payload({ ...single, kind: "training" }).target_players, 1);
  assert.equal(session.coach, "Миша");
  assert.equal(session.target_players, 10);
  assert.equal(session.max_players, 60);
  assert.equal(session.payment_timing, "before");
});


it("repeats conditions without an old date, bill, roster, venue booking or credentials",()=>{
  const past = {id:"past",participants:[{}],payment_details:{},invite_token:"private",start_at:new Date(2026,1,8,23,30).toISOString(),
    status:"closed",title:"Футбол",duration_minutes:90,players_per_team:6,teams_count:2,team_format:true,max_players:12,
    reserve_limit:3,hourly_rate:600,price:75,location:{title:"Поле"},city:"Киев"} as GameSummary;
  const patch=repeatConditions(past);
  const d={...valid,...patch};
  assert.equal(d.date,valid.date);
  assert.equal(endLabel(d),"01:00 на следующий день");
  for(const key of ["participants","price","invite_token","payment_details","id","date"]) assert.ok(!(key in patch));
  assert.equal(d.rental,undefined);
  const result=validateCreateGameForm(d,limits,now);
  assert.ok(result.ok);
  assert.equal(result.payload.max_players,12);
  assert.equal(result.payload.reserve_limit,3);
  assert.equal(result.payload.hourly_rate,600);
  assert.ok(!("entry_fee" in result.payload));
});

it("separates pending, fixed and free and sends explicit clears only on change",()=>{
  for(const entryFee of [null,"0","150"]){
    const result=validateCreateGameForm({...valid,entryFee,venue:"",organizerPlays:true},limits,now);
    assert.ok(result.ok);
    assert.equal(result.payload.entry_fee,entryFee===null?null:Number(entryFee));
    assert.equal(result.payload.organizer_plays,true);
    assert.equal(result.payload.location_pending,true);
    const original={...result.payload,location:{title:"А"},price:20,fixed_fee:true} as unknown as GameSummary;
    const patch=editConditions(original,result.payload);
    assert.equal(patch.location,null);
    assert.equal(patch.entry_fee,result.payload.entry_fee);
  }
  const g={price_pending:true,price:0,hourly_rate:0,max_players:12,confirmed_count:12,reserve_limit:3,reserve_count:3} as GameSummary;
  assert.equal(isFreeGame(g),false);
  assert.equal(gameTerms(g).cost,"Цену уточним");
  assert.equal(noPlaces(g),true);
  assert.equal(noPlaces({...g,reserve_count:2}),false);
  assert.equal(noPlaces({...g,reserve_limit:undefined}),false);
});

it("keeps a separately selected player fee when choosing a venue in the editor", () => {
  const field = catalogField(item, item.spaces.a);
  for (const entryFee of [null,"0","150"]) {
    const body = payload({...valid, entryFee, ...chooseField(field,undefined,true)});
    assert.equal(body.hourly_rate,0);
    assert.equal(body.entry_fee,entryFee===null?null:Number(entryFee));
    assert.equal(body.location?.title,field.location.title);
  }
});
