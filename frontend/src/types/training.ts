export type Category =
  "coach" | "keeper_coach" | "keeper" | "partner" | "referee" | "organizer" | "assistant";
export interface Provider {
  name: string;
  city: string;
  description: string;
  experience: string;
  qualification: string;
}
export interface Rental {
  venue: string;
  booking: string;
}
export interface Ticket {
  id: string;
  owner: string;
  mine: boolean;
  revision: number;
  player: string;
  name: string;
  series?: string;
  count: number;
  remaining: number;
  held: number;
  spent: number;
  until: number;
  bill: Bill;
}
export interface Bill {
  amount: number;
  paid: number;
  refunded: number;
  payments: { at: number; amount: number; refund: boolean }[];
}
export interface Reviews {
  rating?: number;
  reviews?: { stars: number; text: string; at: number }[];
}
export interface Exercise {
  name: string;
  minutes: number;
  goal: string;
  equipment: string;
}
interface Player {
  entry: string;
  state: "main" | "reserve" | "left";
  manual: boolean;
  present?: boolean;
  bill: Bill;
  advice: string;
}
export interface Lesson extends Reviews {
  id: string;
  owner: string;
  mine: boolean;
  series: string;
  title: string;
  city: string;
  club?: string;
  zone: string;
  start: number;
  end: number;
  duration: number;
  format: "individual" | "pair" | "group";
  state: "open" | "draft" | "running" | "cancelled" | "finished";
  valid: boolean;
  invited: boolean;
  coach?: Category;
  host: string;
  price: number;
  capacity: number;
  private: boolean;
  count: number;
  reserve: number;
  can_join: boolean;
  position?: number;
  place: string;
  revision: number;
  exercises: Exercise[];
  reviewed: boolean;
  rental?: Rental;
  players?: (Player & { ticket: boolean; name: string })[];
  my?: Player & { ticket?: string };
  invites?: { id: string; name: string }[];
}
export interface Terms {
  id: string;
  title: string;
  description: string;
  category: Category;
  price: number;
  duration: number;
  city: string;
  place: string;
  club?: string;
  revision: number;
  field_required: boolean;
}
export interface Offer extends Terms, Reviews {
  owner?: string;
  mine: boolean;
  starts: number[];
  slots: number[];
  provider: Provider;
  active: boolean;
  valid: boolean;
  verified: boolean;
}
export interface Order {
  id: string;
  owner: string;
  mine: boolean;
  admin: boolean;
  customer: string;
  provider: Provider;
  terms: Terms;
  start: number;
  end: number;
  revision: number;
  valid: boolean;
  state:
    | "requested"
    | "held"
    | "confirmed"
    | "performed"
    | "expired"
    | "disputed"
    | "completed"
    | "cancelled"
    | "rejected";
  until?: number;
  deadline?: number;
  rental?: Rental;
  field_booked: boolean;
  reviewed: boolean;
  bill: Bill;
  history: { action: string; at: number; note?: string }[];
}
interface Proof {
  id: string;
  proof: string;
  at: number;
}
export interface Dashboard {
  id: string;
  admin: boolean;
  wide: boolean;
  alerts: boolean;
  clubs: { id: string; name: string; manage: boolean; coach: boolean }[];
  profile?: Provider;
  checks: Partial<Record<Category, { pending?: Proof; until?: number; note?: string }>>;
  requests: (Proof & { category: Category; owner: string; profile: Provider })[];
  rentals: (Rental & { name: string; start: number; end: number })[];
  lessons: Lesson[];
  tickets: Ticket[];
  orders: Order[];
  offers: Offer[];
}
