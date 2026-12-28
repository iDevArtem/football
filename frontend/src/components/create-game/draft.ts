import type { Call } from "../../types/community";
import type { ClubDetail, ClubLocation, FieldLimits, User } from "../../types/domain";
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

export function callField(call?: Call, item?: Summary): FieldChoice | undefined {
  if (!call?.pitch || !item?.venue.published || item.id !== call.pitch.venue) return;
  const space = item.spaces[call.pitch.space];
  if (!space?.published || item.venue.city.trim().toLowerCase() !== call.city.trim().toLowerCase()) return;
  return catalogField(item, space);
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

export function chooseField(field: FieldChoice, rental?: Rental): Partial<Draft> {
  return {
    field,
    rental,
    venue: getLocationLabel(field.location),
    city: field.city,
    baseDefaultLocation: field.location,
    hourlyRate: String(field.rate),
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
    hourlyRate: String(club?.default_hourly_rate ?? 0),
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
  call?: Call,
): Draft {
  const initial = {
    title: "Футбол",
    date: getDefaultGameDate(),
    time: "19:00",
    friendsOpenAfterHours: "6",
    ...organizerDefaults(user, limits, club, call ? undefined : rental),
  };
  if (!call) return initial;
  return {
    ...initial,
    ...slotValues(call.start, Math.floor((call.end - call.start) / 60000)),
    ...capacityValues("10", limits),
    city: call.city,
    selectedClubId: call.club_id || "",
    isPublic: false,
    venue: "",
    baseDefaultLocation: null,
    hourlyRate: "0",
  };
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

export function callPayload(payload: CreateGamePayload) {
  return {
    ...(payload.kind && payload.kind !== "match" && { kind: payload.kind }),
    ...(payload.coach && { coach: payload.coach }),
    ...(payload.payment_timing && { payment_timing: payload.payment_timing }),
    ...(payload.target_players && payload.target_players !== payload.max_players && { target_players: payload.target_players }),
    ...(payload.program && { program: payload.program }),
    title: payload.title,
    capacity: payload.max_players,
    hourly_rate: payload.hourly_rate,
    field: getLocationLabel(payload.location),
  };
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
