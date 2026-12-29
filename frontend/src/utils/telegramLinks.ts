// Telegram can restore the original start_param on reload. Keep a specific
// destination (including a new match invitation) ahead of that saved value.
export function telegramStartPath(
  startParam: string,
  location: Pick<Location, "pathname" | "search">
): string | null {
  if (location.pathname !== "/" && location.pathname !== "/app") return null;
  if (new URLSearchParams(location.search).get("game_id")?.trim()) return null;

  if (startParam === "community") return "/cabinet/community";
  if (startParam === "training_work") return "/training?tab=mine&work=1";
  if (startParam === "training_mine") return "/training?tab=mine";
  const rental = startParam.match(/^rental_([a-f0-9]{24})$/i);
  if (rental) return `/venues/${rental[1]}?tab=bookings&player=1`;
  const journal = startParam.match(/^venue_work_([a-f0-9]{24})$/i);
  if (journal) return `/venues/${journal[1]}?tab=bookings&work=1`;
  const bookings = startParam.match(/^bookings_([a-f0-9]{24})$/i);
  if (bookings) return `/venues/${bookings[1]}?tab=bookings`;

  const game = startParam.match(/^game_([a-f0-9]{24})(?:_([A-Za-z0-9_-]+))?$/i);
  if (!game) return null;
  const invite = game[2] ? `?invite=${encodeURIComponent(game[2])}` : "";
  return `/cabinet/games/${game[1]}${invite}`;
}
