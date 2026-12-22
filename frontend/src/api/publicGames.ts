import type { GameSummary } from "../types/domain";
import { apiRequest } from "./client.ts";

interface Page {
  items: GameSummary[];
  next: string | null;
}

// Reload all requested pages together so a moved or cancelled match can't linger in the feed.
export async function loadPublicGames(pages: number, signal: AbortSignal) {
  const games = new Map<string, GameSummary>();
  let cursor: string | null = null;
  for (let i = 0; i < pages; i++) {
    const query = new URLSearchParams({ paged: "true" });
    if (cursor) query.set("cursor", cursor);
    const response = await apiRequest<Page | GameSummary[]>(`/games/public?${query}`, {
      signal, cache: "no-store",
    });
    // An older server returns a single array during a rolling update.
    const page = Array.isArray(response) ? { items: response, next: null } : response;
    for (const game of page.items) games.set(game.id, game);
    cursor = page.next;
    if (!cursor) break;
  }
  return { games: Array.from(games.values()), hasMore: Boolean(cursor) };
}
