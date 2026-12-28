import type { Runner } from "./players";

export function chatInterval(open: boolean, groups: number) {
  // Preview expires after seven seconds on the server, including on an empty field.
  return open ? 2000 : groups ? 3000 : 5000;
}

export const reactions = {
  "👋": "Привет",
  "👍": "Класс",
  "⚽": "Играем",
  "😂": "Смешно",
  "❤️": "Сердце",
};

export type Reaction = keyof typeof reactions;
export type Content = { text: string; reaction?: never } | { reaction: Reaction; text?: never };

export interface Message {
  id: string;
  at: number;
  name: string;
  mine: boolean;
  text?: string | null;
  reaction?: Reaction | null;
  anchors?: string[];
  remaining?: number;
}
export interface ChatPage {
  items: Message[];
  before?: string | null;
}

export interface Speech extends Message {
  until: number;
}

// The server deduplicates speakers without publishing account ids. Use remaining
// time instead of comparing the server's clock with the phone's.
export function speechFor(page: ChatPage, received: number): Speech[] {
  return page.items
    .flatMap((m) => (m.remaining && m.remaining > 0 ? [{ ...m, until: received + m.remaining }] : []))
    .slice(-3);
}

export function chatAppearance({ mine, name }: Message) {
  const appearance = name.codePointAt(0) ?? 0;
  return mine ? { team: 0, index: 0 } : { team: appearance % 6, index: appearance % 3 };
}

// Neighbours share the space above their group. Start with the newest speaker,
// then give the others a turn within the original seven seconds.
export function placeSpeech(actors: Runner[], speech: Speech[], turn = 0) {
  const groups = new Map<string, { key: string; message: Speech }[]>();
  const sideline: Speech[] = [];
  for (const message of speech) {
    const actor = actors.find((p) => (message.mine ? p.self : message.anchors?.includes(p.key)));
    if (!actor) sideline.push(message);
    else groups.set(actor.call, [{ key: actor.key, message }, ...(groups.get(actor.call) ?? [])]);
  }
  const speaking = new Map<string, Speech>();
  let queue = "";
  for (const members of groups.values()) {
    const { key, message } = members[turn % members.length];
    speaking.set(key, message);
    // With at most three speakers, only one group can need a rotation.
    if (members.length > 1) queue = members.map((m) => m.message.id).join(",");
  }
  return { speaking, sideline, groups, queue };
}

export function demoChat(now = Date.now()): Message[] {
  return [
    { id: "1", at: now - 235000, mine: false, name: "Лена", text: "Кто сегодня играет?" },
    {
      id: "2",
      at: now - 179000,
      mine: false,
      name: "Виктор",
      text: "Мы в семь, в парке.",
      anchors: ["blue"],
    },
    { id: "3", at: now - 125000, mine: false, name: "Дима", text: "Сколько вас?" },
    {
      id: "4",
      at: now - 57000,
      mine: false,
      name: "Виктор",
      text: "Нас девять. Нужен вратарь.",
      anchors: ["blue"],
    },
  ];
}
