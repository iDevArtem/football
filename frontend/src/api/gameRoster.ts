import { apiRequest } from "./client";
import type { GameParticipant } from "../types/domain";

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
