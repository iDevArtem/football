import { useState } from "react";
import { addParticipant, changeParticipant } from "../../api/gameRoster";
import type { GameParticipant, GameSummary } from "../../types/domain";
import { useTelegram } from "../../hooks/useTelegram";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { placeLabel } from "./lobby";

export const actionLabels = {
  confirmed: "Перевести в основу",
  reserve: "Перевести в резерв",
  removed: "Убрать из состава",
};

export type RosterChange = {
  id: string;
  from: GameParticipant["status"];
  to: keyof typeof actionLabels;
};
type Props = {
  game: GameSummary;
  base: GameParticipant[];
  reserve: GameParticipant[];
  edit: "add" | RosterChange;
  guestLimit?: number;
  refresh: () => Promise<void>;
  close: () => void;
  done: () => void;
};

export function RosterEditor({ game, base, reserve, edit, guestLimit, refresh, close, done }: Props) {
  const change = edit === "add" ? null : edit;
  const target =
    change && [...base, ...reserve].find((p) => p.id === change.id && p.status === change.from);
  const full = base.length >= game.max_players;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [byAccount, setByAccount] = useState(false);
  const [manual, setManual] = useState(false);
  const [name, setName] = useState("");
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const hide = () => {
    if (!busy) close();
  };
  async function run(action: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      await action();
      await refresh();
      hapticNotification("success");
      toast(success);
      done();
    } catch (err) {
      hapticNotification("error");
      setFailure(err instanceof Error ? err.message : "Проверьте состав перед повтором");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalSheet
      open
      title={change ? actionLabels[change.to] + "?" : "Добавить участника"}
      onClose={hide}
    >
      <div className="lv lobby-sheet">
        {failure && <p role="alert">{failure}</p>}
        {!change ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim() || (!byAccount && !guestLimit)) return;
              void run(
                () => addParticipant(game.id, name, byAccount, manual ? "reserve" : "confirmed"),
                "Участник добавлен",
              );
            }}
          >
            <div className="prep-row">
              {[false, true].map((account) => (
                <button
                  key={String(account)}
                  type="button"
                  disabled={busy}
                  aria-pressed={byAccount === account}
                  onClick={() => {
                    setByAccount(account);
                    setName("");
                    setFailure("");
                  }}
                >
                  {account ? "Аккаунт" : "Гость"}
                </button>
              ))}
            </div>
            <label>
              {byAccount ? "ID аккаунта из профиля" : "Имя гостя"}
              <input
                value={name}
                disabled={busy}
                required
                maxLength={byAccount ? 24 : guestLimit}
                pattern={byAccount ? "[a-fA-F0-9]{24}" : undefined}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {!guestLimit && !byAccount && (
              <small>Не загружены ограничения. Повторите загрузку в деталях игры.</small>
            )}
            <label>
              Место
              <select
                disabled={busy}
                value={manual ? "manual" : "normal"}
                onChange={(e) => setManual(e.target.value === "manual")}
              >
                <option value="normal">{full ? "В очередь резерва" : "В основу по очереди"}</option>
                <option value="manual">В ручной резерв</option>
              </select>
            </label>
            <button
              className="main-action"
              disabled={busy || !name.trim() || (!byAccount && !guestLimit)}
            >
              Добавить
            </button>
          </form>
        ) : target ? (
          <>
            <b>
              {target.display_name} · {placeLabel(target, base, reserve)}
            </b>
            <p>
              {change.to === "removed"
                ? "Участник будет исключён из этой игры."
                : change.to === "reserve"
                  ? "Вернуть игрока из ручного резерва сможет организатор."
                  : full
                    ? "Последний игрок основы перейдёт в очередь резерва."
                    : "Игрок займёт свободное место."}
            </p>
            {game.live_summary?.state === "ready" && (
              <p>Перед стартом понадобится заново подтвердить состав.</p>
            )}
            <button
              className={change.to === "removed" ? "lobby-remove" : "main-action"}
              disabled={busy}
              onClick={() =>
                run(() => changeParticipant(game.id, target.id, change.to), "Состав обновлён")
              }
            >
              {actionLabels[change.to]}
            </button>
            <button onClick={hide} disabled={busy}>
              Отмена
            </button>
          </>
        ) : (
          <p>Состав изменился. Сверьте список перед действием.</p>
        )}
      </div>
    </ModalSheet>
  );
}
