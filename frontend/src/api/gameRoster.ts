import { apiRequest } from "./client.ts";
import type { GameParticipant } from "../types/domain";

export function joinGame(gameId: string, invite?: string | null) {
  const query = invite ? `?invite=${encodeURIComponent(invite)}` : "";
  return apiRequest<{ status: "confirmed" | "reserve" }>(
    `/games/${gameId}/join${query}`,
    { method: "POST" },
  );
}

export function leaveGame(gameId: string) {
  return apiRequest<{ status: "declined" }>(`/games/${gameId}/leave`, { method: "POST" });
}

export function addParticipant(
  gameId: string,
  value: string,
  byAccount: boolean,
  status: "confirmed" | "reserve" = "confirmed",
) {
  return apiRequest<GameParticipant>(
    `/admin/games/${gameId}/participants` + (byAccount ? "" : "/guest"),
    {
      method: "POST",
      body: JSON.stringify({ [byAccount ? "user_id" : "display_name"]: value.trim(), status }),
    },
  );
}

export function changeParticipant(
  gameId: string,
  id: string,
  status: "confirmed" | "reserve" | "removed",
) {
  return apiRequest(
    `/admin/games/${gameId}/participants/${id}`,
    status === "removed" ? { method: "DELETE" } : { method: "PATCH", body: JSON.stringify({ status }) },
  );
}
