// Telegram can restore the original start_param on reload. Keep a specific
// destination (including a new match invitation) ahead of that saved value.
export function telegramStartPath(
  startParam: string,
  location: Pick<Location, "pathname" | "search">
): string | null {
  if (location.pathname !== "/" && location.pathname !== "/app") return null;
  if (new URLSearchParams(location.search).get("game_id")?.trim()) return null;

  if (startParam === "community") return "/cabinet/community";
  if (startParam === "training_mine") return "/training?tab=mine";
  const bookings = startParam.match(/^bookings_([a-f0-9]{24})$/i);
  if (bookings) return `/venues/${bookings[1]}?tab=bookings`;

  const game = startParam.match(/^game_([a-f0-9]{24})(?:_([A-Za-z0-9_-]+))?$/i);
  if (!game) return null;
  const invite = game[2] ? `?invite=${encodeURIComponent(game[2])}` : "";
  return `/cabinet/games/${game[1]}${invite}`;
}
