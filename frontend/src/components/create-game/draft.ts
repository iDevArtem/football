import type { ClubDetail, ClubLocation, FieldLimits, GameSummary, User } from "../../types/domain";
import type { Booking, Summary, Space } from "../../types/venues";
import {
  getDefaultGameDate,
  getLocationLabel,
  inferFormatFromMaxPlayers,
  gameStepError,
  type CreateGameFormValues,
  type CreateGamePayload,
} from "../../utils/createGame.ts";

export type FieldChoice = {
  venueId: string;
  city: string;
  location: ClubLocation;
  rate: number;
  surface: string;
  lights: boolean;
};
export interface Rental extends FieldChoice {
  bookingId: string;
  revision: number;
  time: number;
  duration: number;
}
export type Draft = CreateGameFormValues & { field?: FieldChoice; rental?: Rental };
export type Patch = (changes: Partial<Draft>) => void;

export function catalogField(item: Summary, space: Space): FieldChoice {
  const { venue } = item;
  return {
    venueId: item.id,
    city: venue.city,
    location: {
      title: venue.name + " · " + space.name,
      address: venue.address,
      latitude: venue.lat,
      longitude: venue.lng,
    },
    rate: Math.round(space.rate / 100),
    surface: space.surface,
    lights: space.lights,
  };
}

export function gameRental(item: Summary, booking: Booking, now = Date.now()): Rental | undefined {
  const space = item.spaces[booking.space];
  if (!space || !booking.mine || booking.game || booking.state !== "confirmed" || booking.start <= now)
    return;
  const duration = (booking.end - booking.start) / 60000;
  if (!Number.isInteger(duration) || duration < 15 || duration > 480) return;
  return {
    ...catalogField(item, space),
    bookingId: booking.id,
    revision: booking.revision,
    time: booking.start,
    duration,
    rate: Math.round(((booking.amount / 100) * 3600000) / (booking.end - booking.start)),
  };
}

export function matchesRental(rental: Rental, start: string, duration: number) {
  return Date.parse(start) === rental.time && duration === rental.duration;
}

export function slotValues(start: number, duration: number) {
  const date = new Date(start);
  return {
    date: date.toLocaleDateString("sv-SE"),
    time: date.toTimeString().slice(0, 5),
    durationMinutes: String(duration),
  };
}

export function chooseField(field: FieldChoice, rental?: Rental, preservePrice = false): Partial<Draft> {
  return {
    venueHint: "", venueSetting: "", venueAddress: "",
    field,
    rental,
    venue: getLocationLabel(field.location),
    city: field.city,
    baseDefaultLocation: field.location,
    ...((rental || !preservePrice) && {entryFee: undefined, hourlyRate: String(field.rate)}),
    ...(rental && slotValues(rental.time, rental.duration)),
  };
}

export function capacityValues(capacity: string, limits: FieldLimits) {
  const { teamsCount, playersPerTeam } = inferFormatFromMaxPlayers(Number(capacity), limits);
  return {
    teamsCount: String(teamsCount),
    playersPerTeam: String(playersPerTeam),
    maxPlayers: capacity,
  };
}

export function changeFormat(teamsCount: string, playersPerTeam: string, limits: FieldLimits) {
  const n = Number(teamsCount),
    p = Number(playersPerTeam);
  const valid =
    Number.isInteger(n) &&
    n >= limits.min_teams &&
    n <= limits.max_teams &&
    Number.isInteger(p) &&
    p >= limits.min_players_per_team &&
    p <= limits.max_players_per_team;
  return {
    teamsCount,
    playersPerTeam,
    ...(valid && { maxPlayers: String(Math.min(n * p, limits.max_players)) }),
  };
}

export function organizerDefaults(user: User, limits: FieldLimits, club?: ClubDetail, rental?: Rental) {
  const baseDefaultLocation = club ? club.default_location : user.default_location;
  return {
    venueHint: "", venueSetting: "" as const, venueAddress: "",
    teamFormat: false,
    flexible: false,
    targetPlayers: "",
    paymentTiming: "after" as const,
    selectedClubId: club?.id || "",
    isPublic: club?.visibility === "public",
    venue: getLocationLabel(baseDefaultLocation),
    baseDefaultLocation,
    city: (club ? club.city : user.city)?.trim() || "",
    ...capacityValues(String(club?.default_max_players ?? 10), limits),
    entryFee: undefined, hourlyRate: String(club?.default_hourly_rate ?? 0),
    durationMinutes: String(club?.default_duration_minutes ?? 90),
    field: undefined,
    rental: undefined,
    ...(rental && chooseField(rental, rental)),
  };
}

export function newDraft(
  user: User,
  limits: FieldLimits,
  club?: ClubDetail,
  rental?: Rental,
): Draft {
  const initial = {
    title: "Футбол",
    date: getDefaultGameDate(),
    time: "19:00",
    friendsOpenAfterHours: "6",
    ...organizerDefaults(user, limits, club, rental),
  };
  return initial;
}

export function creationRequest(payload: CreateGamePayload, keys: Map<string, string>) {
  const body = JSON.stringify(payload);
  let key = keys.get(body);
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    keys.set(body, key);
  }
  return { ...payload, creation_key: key };
}

export function endLabel(draft: Draft) {
  const start = new Date(draft.date + "T" + draft.time + ":00");
  const duration = Number(draft.durationMinutes);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isInteger(duration) ||
    duration <= 0 ||
    duration > 480
  )
    return "";
  const end = new Date(start.getTime() + 60000 * duration);
  return (
    end.toTimeString().slice(0, 5) +
    (end.toDateString() === start.toDateString() ? "" : " на следующий день")
  );
}

// Only non-sensitive, numeric preferences from a successful personal game.
// Access, location, rates and bookings always come from the current context.
export function gamePreferences(draft: Draft) {
  const { teamsCount, playersPerTeam, maxPlayers, durationMinutes, friendsOpenAfterHours } = draft;
  return { teamsCount, playersPerTeam, maxPlayers, durationMinutes, friendsOpenAfterHours };
}

export function restorePreferences(draft: Draft, limits: FieldLimits, saved: unknown) {
  if (!saved || typeof saved !== "object") return draft;
  const preferences = gamePreferences(draft);
  for (const key of Object.keys(preferences) as (keyof typeof preferences)[]) {
    const value = (saved as Record<string, unknown>)[key];
    if (typeof value !== "string" || !/^\d+$/.test(value)) return draft;
    preferences[key] = value;
  }
  const next = { ...draft, ...preferences };
  if (draft.rental) next.durationMinutes = draft.durationMinutes;
  if (gameStepError("format", { ...next, teamFormat: true }, limits) || gameStepError("terms", next, limits)
    || Number(next.durationMinutes) < limits.min_duration_minutes
    || Number(next.durationMinutes) > limits.max_duration_minutes) return draft;
  return next;
}


// Whitelist the playing conditions. History can include private invitations and settled bills.
export function repeatConditions(game: GameSummary): Partial<Draft> {
  const { time, durationMinutes } = slotValues(Date.parse(game.start_at), game.duration_minutes);
  const location = game.location;
  return {
    title: game.title, time, durationMinutes, city: game.city || "",
    teamsCount: String(game.teams_count || 2), playersPerTeam: String(game.players_per_team || 5),
    teamFormat: game.team_format, flexible: !!game.flexible_capacity,
    maxPlayers: String(game.flexible_capacity ? game.target_players || game.max_players : game.max_players),
    targetPlayers: game.target_players && game.target_players !== game.max_players ? String(game.target_players) : "",
    reserveLimit: game.reserve_limit == null ? undefined : String(game.reserve_limit),
    friendsOpenAfterHours: String(game.friends_open_after_hours ?? 6),
    paymentTiming: game.payment_timing || "after",
    hourlyRate: String(game.hourly_rate),
    entryFee: game.price_pending ? null : game.fixed_fee ? String(game.price) : undefined,
    venue: getLocationLabel(location), baseDefaultLocation: location,
    venueHint: "", venueSetting: "", venueAddress: "", field: undefined, rental: undefined,
  };
}

export function editConditions(game: GameSummary, body: CreateGamePayload) {
  const changes: Record<string, unknown> = { expected_version: game.join_version };
  for (const key of ["title", "duration_minutes", "friends_open_after_hours", "is_public"] as const) {
    if (body[key] !== game[key]) changes[key] = body[key];
  }
  if (Date.parse(body.start_at) !== Math.floor(Date.parse(game.start_at) / 60000) * 60000)
    changes.start_at = body.start_at;
  if (!game.club_id && (body.city || "") !== (game.city || "")) changes.city = body.city || null;
  if (JSON.stringify(body.location || null) !== JSON.stringify(game.location || null))
    changes.location = body.location || null;
  if ("entry_fee" in body) {
    if (body.entry_fee === null ? !game.price_pending : !game.fixed_fee || game.price !== body.entry_fee)
      changes.entry_fee = body.entry_fee;
  } else if (game.fixed_fee || game.price_pending || body.hourly_rate !== game.hourly_rate) {
    changes.hourly_rate = body.hourly_rate;
  }
  if ((body.payment_timing || "after") !== (game.payment_timing || "after"))
    changes.payment_timing = body.payment_timing || "after";
  if (body.reserve_limit !== (game.reserve_limit ?? undefined)) changes.reserve_limit = body.reserve_limit ?? null;
  if (body.max_players !== game.max_players || body.team_format !== game.team_format ||
      (body.team_format && (body.teams_count !== game.teams_count || body.players_per_team !== game.players_per_team))) {
    Object.assign(changes, { teams_count: body.teams_count, players_per_team: body.players_per_team,
      team_format: body.team_format, max_players: body.max_players, target_players: body.target_players });
  } else if (body.target_players !== (game.target_players ?? game.max_players)) changes.target_players = body.target_players;
  return changes;
}
