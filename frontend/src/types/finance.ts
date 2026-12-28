export interface Amounts {
  amount: number;
  net: number;
  returned: number;
  debt: number;
  refund_due: number;
}
export interface Line extends Amounts {
  id: string;
  name: string;
  version: number;
  mine: boolean;
  included: boolean;
  history?: { action: string; at: number; delta: number; method?: string; note?: string }[];
}
export interface Collection {
  provisional?: boolean;
  suggested?: number;
  id: string;
  title: string;
  at: number;
  state: string;
  manager: boolean;
  lines: Line[];
  total?: number;
  charged?: number;
  net?: number;
  rounding?: number;
  eligible?: boolean;
  club?: string;
  posted?: boolean;
  in_cash?: number;
  missing?: boolean;
}
export interface Operation extends Amounts {
  id: string;
  kind: "booking" | "order" | "archive" | "lesson";
  title: string;
  state: string;
  at: number;
  mine: boolean;
  manager: boolean;
  entry?: string;
  venue?: string;
}
export interface Fee {
  id: string;
  member: string;
  at: number;
  until?: number;
  note: string;
  amount: number;
  net: number;
  cancelled: boolean;
}
export type Right = "read" | "create" | "confirm" | "refund" | "reconcile";
interface ClubSummary {
  name: string;
  fees: Fee[];
  rights: Right[];
}
export interface Dashboard {
  games: Collection[];
  clubs: (ClubSummary & { id: string })[];
  operations: Operation[];
  admin: boolean;
  as_of: number;
}
export interface Entry {
  id: string;
  delta: number;
  kind: string;
  note: string;
  state: "posted" | "pending" | "cancelled";
  actor: string;
  at: number;
  returned?: number;
  source?: string;
  approved_by?: string;
}
export interface Book extends ClubSummary {
  version: number;
  owner: boolean;
  balance?: number;
  people: { id: string; name: string }[];
  entries: Entry[];
  audit: { at: number; actor: string; action: string; note: string; member?: string; rights: Right[] }[];
  grants: Record<string, { until: number; rights: Right[] }>;
  reconciliation?: { expected: number; actual: number; at: number; note: string };
}
export interface Preview {
  version: number;
  plans: Record<string, string>;
  state: string;
  features: Record<string, number | null>;
  used: Record<string, number>;
  subscription?: { until: number; plan: string; source: string; period: string };
  codes: Record<string, { limit: number; used: number; until: number; plan: string }>;
  usage: { id: string; period: string; feature: string; released: boolean }[];
}
