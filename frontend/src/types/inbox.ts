import type { Offer } from "./community";

export type Group = "invites" | "requests" | "sent" | "updates";
interface NoticeBase {
  id: string;
  group: Group;
  at: number;
  target: string;
  read: boolean;
  name?: string;
  title?: string;
  start?: number;
  expires?: number;
}

export type Notice = NoticeBase &
  (
    | { kind: "friend"; name: string }
    | { kind: "game"; name: string; game: Offer }
    | { kind: "club"; name: string; club_name: string }
    | { kind: "membership"; title: string; club: string; state: "active" | "pending" | "rejected" }
    | {
        kind: "match";
        title: string;
        start: number;
        state: "confirmed" | "reserve" | "cancelled";
        previous_start?: number;
        place_changed?: boolean;
      }
    | { kind: "lesson"; title: string; start: number; name: string }
    | { kind: "booking"; title: string; start: number; venue: string; state: "requested" | "cancel" }
    | { kind: "order"; title: string; start: number; state: "requested" | "held" | "performed" }
    | ({
        name: string;
        title: string;
        area: string;
        city: string;
        price: number;
        payer: "player" | "organizer";
        start: number;
      } & (
        | { kind: "reply"; key: string; available: boolean; searching?: boolean }
        | {
            kind: "call";
            key: string;
            state: "pending" | "accepted" | "rejected";
            game?: Offer;
            training?: string;
            public_game?: string;
          }
      ))
  );
export interface Inbox {
  items: Notice[];
  unread: number;
  as_of: number;
}
