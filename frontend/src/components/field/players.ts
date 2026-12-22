import type { Call } from "../../types/community";

export const defaultFieldCity = "Кропивницкий";

export interface Runner {
  key: string;
  call: string;
  name: string;
  self: boolean;
  description?: string;
  pending?: number;
}

const onField = (state?: string) => ["accepted", "joining", "joined"].includes(state);

// The public count includes the accepted replies. Only the author receives their aliases.
export function group(row?: Call): Runner[] {
  if (!row) return [{ key: "preview", call: "", name: "Вы", self: true, description: "Кто со мной на футбол?" }];
  const players: Runner[] = [{
    key: row.id, call: row.id, name: row.mine ? "Вы" : row.name, self: row.mine,
    description: row.description,
    pending: row.replies?.filter(r => r.state === "pending").length,
  }];
  const visible = row.replies?.filter(r => onField(r.state)) ?? [];
  const participating = !row.mine && onField(row.response);
  for (let i = 0; i < row.places - row.left; i++) {
    const self = participating && i === 0;
    const slot = self ? "me" : visible[i]?.key ?? ("slot" + (i - Number(participating)));
    players.push({
      key: row.id + "-" + slot,
      call: row.id,
      name: self ? "Вы" : visible[i]?.name || "Игрок " + (i + 2),
      self,
    });
  }
  return players;
}

// Only the author sees incoming replies. Other viewers can see their own seat.
export function waiting(row: Call): Runner[] {
  if (!row.mine) return row.response === "pending"
    ? [{ key: row.id + "-me", call: row.id, self: true, name: "Вы" }] : [];
  return (row.replies ?? []).filter(r => r.state === "pending").map(r => ({
    key: row.id + "-" + r.key, call: row.id, self: false, name: r.name,
  }));
}
