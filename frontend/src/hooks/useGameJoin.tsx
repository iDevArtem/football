import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { joinGame } from "../api/gameRoster";
import { gameTerms, gathering } from "../components/game/lobby";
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
  const [paid, setPaid] = useState<{ id: string; version?: string; reserve: boolean }>();
  const locked = useRef(false);
  useEffect(() => { setReserveFor(undefined); setPaid(undefined); }, [game?.id]);

  function join(allowReserve: boolean) {
    if (!game || locked.current) return;
    if (game.price > 0 || game.hourly_rate > 0) {
      setPaid({ id: game.id, version: game.join_version, reserve: allowReserve });
      return;
    }
    return submit(allowReserve, game.join_version);
  }

  async function submit(allowReserve: boolean, version?: string) {
    if (!game || locked.current) return;
    locked.current = true;
    setJoining(true);
    hapticImpact("medium");
    let needsConsent = false;
    try {
      setPaid(undefined);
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
    <>
    {game && paid && paid.id === game.id && (
      <ModalSheet open onClose={() => setPaid(undefined)} title="Подтвердите условия">
        <div className="stack">
          <b>{game.title} · {gameTerms(game).cost}</b>
          {gathering(game) && <p>Сбор игроков. После подтверждения встречи ваша запись сохранится.</p>}
          {game.hourly_rate > 0 && <p>Аренда {game.hourly_rate} ₴/ч, {game.duration_minutes} мин.
            Итоговую сумму делят между сыгравшими.</p>}
          {paid.version !== game.join_version
            ? <p role="alert">Условия изменились. Проверьте карточку ещё раз.</p>
            : <button className="btn primary" disabled={joining} onClick={() => void submit(paid.reserve, paid.version)}>
                {paid.reserve ? "Согласен, в резерв" : "Согласен, записаться"}
              </button>}
          <button className="btn secondary" onClick={() => setPaid(undefined)}>Назад</button>
        </div>
      </ModalSheet>
    )}
    <ModalSheet
      open={!!game && reserveFor?.id === game.id}
      onClose={declineReserve}
      title="Последнее место заняли"
    >
      <div className="stack">
        <p>Вы ещё не записаны на «{game?.title}». Встать в резерв на случай, если место освободится?</p>
        <button className="btn primary" disabled={joining} onClick={() => void submit(true, reserveFor?.version)}>
          Встать в резерв
        </button>
        <button className="btn secondary" disabled={joining} onClick={declineReserve}>
          Не сейчас
        </button>
      </div>
    </ModalSheet>
    </>
  );
  return { join, joining, confirmation };
}
