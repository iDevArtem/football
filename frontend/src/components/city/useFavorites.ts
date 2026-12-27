import { useState } from "react";
import { useAuth } from "../../hooks/useAuth";

// The scene and directory are keyed by account.
export function useFavorites(demo = false) {
  const { user } = useAuth();
  const favoriteKey = demo ? "" : "city-stars:" + (user?.id || "guest");
  const [favorites, setFavorites] = useState<string[]>(() => {
    if (demo) return ["south"];
    try {
      const parsed = JSON.parse(localStorage.getItem(favoriteKey) || "[]");
      return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
    } catch {
      return [];
    }
  });
  function star(id: string) {
    const next = favorites.includes(id) ? favorites.filter((i) => i !== id) : [...favorites, id];
    setFavorites(next);
    if (!demo)
      try {
        localStorage.setItem(favoriteKey, JSON.stringify(next));
      } catch {
        /* Keep this session. */
      }
  }
  return { favorites, star };
}
