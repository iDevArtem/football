type Accounts = { unique: number; returning: number };

export interface PilotReport {
  start: string;
  end: string;
  games: {
    scheduled: number;
    cancelled: number;
    finished: number;
    places: number;
    confirmed: number;
    reserve: number;
  };
  players: Accounts;
  organizers: Accounts;
  collections: { started: number; closed: number; payers: number; paid: number };
  live: { started: number; finalized: number; corrected_finals: number; aborted: number };
}

const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });

export function share(count: number, total: number) {
  if (!total) return "—";
  return percent.format(count / total);
}

export function pilotRows({ games, players, organizers, collections, live }: PilotReport) {
  return [
    {
      heading: "Игры и состав",
      rows: [
        ["Завершено игр", games.finished, games.scheduled],
        ["Места в основе", games.confirmed, games.places],
        ["Игроки с 2+ играми", players.returning, players.unique],
        ["Организовали 2+ игры", organizers.returning, organizers.unique],
      ],
      note: `В резерве — ${games.reserve}. Учитываем составы завершённых игр. Гости и друзья входят только в число мест.`,
    },
    {
      heading: "Оплаты",
      rows: [
        ["Игры со сбором", collections.started, games.finished],
        ["Закрытые сборы", collections.closed, collections.started],
        ["Оплачено мест", collections.paid, collections.payers],
      ],
      note: "Оплаты считаем по отметкам в игре. В закрытом сборе могут остаться долги.",
    },
    {
      heading: "LIVE",
      rows: [
        ["Итог подтверждён", live.finalized, live.started],
        ["Итоги с исправлениями", live.corrected_finals, live.finalized],
      ],
      note: `Прервано после старта — ${live.aborted}. Черновики не учитываются.`,
    },
  ] as const;
}
