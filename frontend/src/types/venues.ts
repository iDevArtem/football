export interface Hours {
  days: number[];
  start: string;
  end: string;
}
export interface Tariff extends Hours {
  date?: string;
  rate: number;
}
export interface Place {
  name: string;
  description: string;
  photos: string[];
  hours: Hours[];
  holidays: string[];
  amenities: string;
  rules: string;
  published: boolean;
}
export interface Venue extends Place {
  city: string;
  address: string;
  contact: string;
  lat: number;
  lng: number;
  zone: string;
  managers?: string[];
}
export interface Space extends Place {
  sports: ["football"];
  size: string;
  surface: string;
  capacity: number;
  lights: boolean;
  equipment: string;
  rate: number;
  tariffs: Tariff[];
  buffer: number;
  manual: boolean;
  deposit: number;
  hold: number;
  cancel_hours: number;
}
export interface Client {
  name: string;
  contact: string;
  rate: number | null;
  space?: string;
}
export interface Review {
  stars: number;
  text: string;
  state: string;
  space?: string;
}
export interface Part {
  minutes: number;
  rate: number;
}
export interface Booking {
  id: string;
  series: string;
  product?: "footbolink";
  sport_code?: "football";
  mine: boolean;
  owner?: string;
  space: string;
  state: string;
  start: number;
  end: number;
  amount: number;
  paid: number;
  refunded: number;
  due: number;
  until?: number;
  hold: number;
  buffer: number;
  parts: Part[];
  note: string;
  address: string;
  rules: string;
  cancel_hours: number;
  cancel_requested?: boolean;
  review?: Review;
  game?: string;
  revision: number;
  history?: {
    by: string;
    action: string;
    at: number;
    note?: string;
    amount?: number;
    previous?: { start?: number; amount?: number };
  }[];
}
export interface Summary {
  id: string;
  venue: Venue;
  spaces: Record<string, Space>;
  admin: boolean;
  manage: boolean;
  rating: number | null;
  votes: number;
  personal: number;
}
export interface Detail extends Summary {
  config: number;
  transactions: boolean;
  alerts: boolean;
  reviews: Review[];
  bookings: Booking[];
  busy?: { space: string; start: number; end: number }[];
  clients: Record<string, Client>;
}
export interface Catalog {
  items: Summary[];
  admin: boolean;
}
export interface Interval {
  start: number;
  end: number;
  state: string;
}
export interface Quote {
  quote: string;
  rows: {
    start: number;
    end: number;
    amount: number;
    before?: number;
    due: number;
    parts: Part[];
    conflict: string;
  }[];
}
