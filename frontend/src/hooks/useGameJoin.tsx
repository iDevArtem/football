import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { joinGame } from "../api/gameRoster";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useToast } from "../components/ui/ToastContext";
import type { GameSummary } from "../types/domain";
import { useTelegram } from "./useTelegram";

export function useGameJoin(
  game: GameSummary | undefined,
  refresh?: () => Promise<unknown>,
  invite?: string | null,
) {
  const { toast } = useToast();
  const { hapticImpact, hapticNotification } = useTelegram();
  const [joining, setJoining] = useState(false);
  const [reserveFor, setReserveFor] = useState<{ id: string; version?: string }>();
  const locked = useRef(false);
  useEffect(() => setReserveFor(undefined), [game?.id]);

  async function join(allowReserve: boolean) {
    if (!game || locked.current) return;
    locked.current = true;
    setJoining(true);
    hapticImpact("medium");
    let needsConsent = false;
    try {
      const version = reserveFor?.id === game.id ? reserveFor.version : game.join_version;
      const result = await joinGame(game.id, invite, allowReserve, version);
      setReserveFor(undefined);
      hapticNotification("success");
      toast(result.status === "reserve" ? "Вы в резерве" : "Вы в основном составе");
    } catch (error) {
      if (!allowReserve && error instanceof ApiError && error.code === "reserve_required") {
        needsConsent = true;
        setReserveFor({ id: game.id, version: game.join_version });
        return;
      }
      setReserveFor(undefined);
      hapticNotification("error");
      toast(error instanceof Error ? error.message : "Ошибка записи", "error");
    } finally {
      try {
        // Keep the selected card visible under the free-places filter until the user decides.
        if (!needsConsent) await refresh?.();
      } finally {
        locked.current = false;
        setJoining(false);
      }
    }
  }

  function declineReserve() {
    if (locked.current) return;
    setReserveFor(undefined);
    void refresh?.();
  }

  const confirmation = (
    <ModalSheet
      open={!!game && reserveFor?.id === game.id}
      onClose={declineReserve}
      title="Последнее место заняли"
    >
      <div className="stack">
        <p>Вы ещё не записаны на «{game?.title}». Встать в резерв на случай, если место освободится?</p>
        <button className="btn primary" disabled={joining} onClick={() => void join(true)}>
          Встать в резерв
        </button>
        <button className="btn secondary" disabled={joining} onClick={declineReserve}>
          Не сейчас
        </button>
      </div>
    </ModalSheet>
  );
  return { join, joining, confirmation };
}
