import type { GameParticipant } from "./domain";

export type Attendance = "present" | "absent" | "unknown";
export type State =
  "draft" | "ready" | "running" | "paused" | "break_time" | "review" | "final" | "aborted";
export type ClockName = "overall" | "period" | "change";
export interface Clock {
  deadline: number | null;
  remaining_ms: number;
}
export interface Team {
  id: string;
  name: string;
  color: string;
  players: string[];
  pinned: string[];
  keeper: string | null;
  captain: string | null;
  ordered?: boolean;
}
export interface Rules {
  mode: "either" | "time" | "goals";
  period_seconds: number;
  periods: number;
  goal_limit: number;
  change_seconds: number;
}
export interface Match {
  id: number;
  pair: string[];
  period: number;
  score: number[];
  lineups: Record<string, string[]>;
  minutes_ms?: Record<string, number>;
  auto_resume_at?: number;
  awaiting_break?: boolean;
  ends_swapped?: boolean;
  swapped_for_next?: boolean;
  field?: Record<string, string[]>;
  substitutions?: {
    match_id: number;
    team_id: string;
    outgoing_id: string;
    incoming_id: string;
    at: number;
  }[];
  reason?: "limit" | "time" | "manual";
}
export interface LiveSummary {
  can_create?: boolean;
  can_open?: boolean;
  session_id?: string;
  roster_key?: string;
  version?: number;
  state?: State;
  attendance?: Record<string, Attendance>;
  played?: string[];
}
export interface Revision {
  session_id: string;
  version: number;
  server_now: number;
  view_revision: string;
}
export interface Goal {
  id: string;
  at: number;
  team_id: string;
  match_id: number;
  period: number | null;
  field?: Record<string, string[]>;
  void?: boolean;
  added_later?: boolean;
  scorer_id?: string | null;
  assist_id?: string | null;
}
export interface Live extends Revision {
  state: State;
  roster_key?: string;
  roster_changed?: boolean;
  roster_changes?: string[];
  attendance?: Record<string, Attendance>;
  allowed_actions: string[];
  manager: boolean;
  is_operator: boolean;
  operator_participant_id?: string;
  people: GameParticipant[];
  size: number;
  rules: Rules;
  clocks: Partial<Record<ClockName, Clock>>;
  current_match: Match | null;
  teams: Team[];
  duration_ms: number;
  matches: Match[];
  standings: {
    id: string;
    place: number;
    goals: number;
    against: number;
    won: number;
    drawn: number;
    lost: number;
    points: number;
  }[];
  goals: Goal[];
  bench?: Record<string, string[]>;
  corrections?: {
    at: number;
    reason: string;
    revision: number | null;
    match_id: number;
    before: Goal | null;
    after: Goal;
  }[];
  can_vote?: boolean;
  result?: { revision: number; at: number; withdrawn?: boolean } | null;
  recent_events: { version: number; type: string; at: number }[];
  capacity_warning?: boolean;
}
export type Send = (action: string, payload?: object) => Promise<Live | undefined>;
export interface LiveControls {
  live: Live;
  send: Send;
  disabled: boolean;
}
