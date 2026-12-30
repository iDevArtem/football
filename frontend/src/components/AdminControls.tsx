import { useEffect, useState, type FormEvent } from "react";
import {
  Archive,
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Flag,
  LockKeyhole,
  LockOpen,
  Play,
  Plus,
  Send,
  UserCog,
  UserPlus,
  Users,
} from "lucide-react";
import { local } from "../utils/localTime";
import { apiRequest } from "../api/client";
import { addParticipant } from "../api/gameRoster";
import { useTelegram } from "../hooks/useTelegram";
import type { FieldLimits, GameSummary, StartPaymentRequest } from "../types/domain";
import { coOrganizerCapacity } from "../utils/organizers";
import { isTraining, minimumPlayers } from "../utils/createGame";
import { isPlaying } from "../utils/payment";
import { closedRegistration, gathering, canManageActiveGame, isFreeGame, liveInProgress } from "./game/lobby";
import { PaymentStart } from "./game/PaymentStart";
import { OrganizersModal } from "./OrganizersModal";
import { ErrorState } from "./ui/Feedback";
import { ModalSheet } from "./ui/ModalSheet";
import { Disclosure } from "./ui/Presence";
import { useToast } from "./ui/ToastContext";

interface AdminControlsProps {
  game: GameSummary;
  limits?: FieldLimits;
  onRefresh: () => Promise<void>;
  onPublish: () => void;
  onLive: () => void;
}

type Dialog = "edit" | "phase" | "guest" | "cancel" | "organizers";

const PHASE_LABELS = ["Запись", "Игра", "Итоги", "Оплата", "Архив"] as const;

function resolvePhaseStep(status: string): number {
  if (status === "game_started") return 1;
  if (status === "finished") return 2;
  if (status === "payment_collection") return 3;
  if (status === "closed") return 4;
  return 0;
}

const transitions = [
  { label: "Начать игру", title: "Начать игру?", Icon: Play },
  { label: "Завершить игру", title: "Завершить игру?", Icon: Flag },
  { label: "Начать сбор оплат", title: "Расчёт аренды", Icon: CreditCard },
  { label: "Закрыть в архив", title: "Закрыть игру?", Icon: Archive },
];

export function AdminControls({ game, limits, onRefresh, onPublish, onLive }: AdminControlsProps) {
  const {
    id: gameId,
    status: gameStatus,
    live_summary: liveSummary,
    friends_allowed: friendsAllowed,
    co_organizers: coOrganizers = [],
    participants = [],
  } = game;
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const capacity = coOrganizerCapacity(coOrganizers.length, game.max_co_organizers_per_game);
  const collecting = gathering(game);
  const [open, setOpen] = useState(collecting);
  const [loading, setLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [score, setScore] = useState(["", ""]);
  const [finishNote, setFinishNote] = useState("");
  const [guestName, setGuestName] = useState("");
  const [byAccount, setByAccount] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);

  const step = resolvePhaseStep(gameStatus);
  const free = isFreeGame(game);
  const archive = step === 3 || (step === 2 && free);
  const overdue = collecting && Date.parse(game.start_at) <= Date.now();
  const confirmLabel = isTraining(game.kind) ? "Подтвердить тренировку" : "Подтвердить игру";
  const transition = collecting
    ? { label: confirmLabel, title: confirmLabel + "?", Icon: Check }
    : transitions[archive ? 3 : step];
  const closed = closedRegistration.includes(gameStatus);
  const RegistrationIcon = closed ? LockOpen : LockKeyhole;
  const Arrow = open ? ChevronUp : ChevronDown;
  const liveFinish = step === 1 && liveInProgress(game);
  const canAdd = step === 0 || (step === 1 && liveSummary?.can_open);
  const canManage = canManageActiveGame(game);

  const unpaidCount = participants.filter((p) => isPlaying(p) && p.payment_status !== "paid").length;

  useEffect(() => {
    setDialog((current) => {
      if (current === "phase" || !canManage) return null;
      if (current === "guest" && !canAdd) return null;
      if (current === "cancel" && step > 1) return null;
      if (current === "organizers" && !game.is_owner) return null;
      return current;
    });
    setActionError(null);
  }, [gameStatus, canManage, canAdd, step, game.is_owner]);

  function openDialog(next: Dialog) {
    setModalError(null);
    setFinishNote("");
    setScore(["", ""]);
    setGuestName("");
    setCancelReason("");
    setByAccount(false);
    setDialog(next);
  }

  function closeDialog() {
    setDialog(null);
  }

  async function toggle(setting: "registration" | "friends") {
    const registration = setting === "registration";
    const body = registration ? { closed: !closed } : { allowed: !friendsAllowed };
    setLoading(true);
    setActionError(null);
    try {
      await apiRequest("/admin/games/" + gameId + "/" + setting + "/toggle", {
        method: "POST",
        body: JSON.stringify(body),
      });
      hapticNotification("success");
      toast(
        registration
          ? closed
            ? "Запись возобновлена"
            : "Запись закрыта"
          : friendsAllowed
            ? "Друзья запрещены"
            : "Друзья разрешены",
      );
      await onRefresh();
    } catch (err: unknown) {
      hapticNotification("error");
      setActionError(err instanceof Error ? err.message : "Не удалось изменить настройки записи");
    } finally {
      setLoading(false);
    }
  }

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || step !== 0) return;
    const form = new FormData(event.currentTarget);
    const venue = String(form.get("venue") || "").trim();
    const city = String(form.get("city") || "").trim();
    const capacity = Number(form.get("capacity"));
    const target = Number(form.get("target"));
    const teamFormat = form.has("teams");
    const start = String(form.get("start") || "");
    const body = {
      ...(venue && venue !== game.location?.title && { venue }),
      ...(start && start !== local(Date.parse(game.start_at)) && { start_at: new Date(start).toISOString() }),
      ...(target && target !== game.target_players && { target_players: target }),
      ...(form.has("teams_count") && teamFormat !== !!game.team_format && { team_format: teamFormat }),
      ...(teamFormat && (Number(form.get("teams_count")) !== game.teams_count ||
        Number(form.get("players_per_team")) !== game.players_per_team) && {
        team_format: true,
        teams_count: Number(form.get("teams_count")),
        players_per_team: Number(form.get("players_per_team")),
      }),
      ...(city && city !== game.city && !game.club_id && { city }),
      ...(capacity && (capacity !== game.max_players || game.flexible_capacity) && {
        max_players: capacity,
        ...(teamFormat && { teams_count: Number(form.get("teams_count")),
          players_per_team: Number(form.get("players_per_team")) }),
      }),
    };
    if (!Object.keys(body).length) return closeDialog();
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest("/admin/games/" + gameId, { method: "PATCH", body: JSON.stringify(body) });
      closeDialog();
      await onRefresh();
      toast("Условия обновлены");
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Не удалось сохранить условия");
    } finally {
      setLoading(false);
    }
  }

  async function advance(payment?: StartPaymentRequest) {
    if (loading || !canManage || liveFinish || (step === 2 && !archive && !payment)) return;
    setLoading(true);
    setModalError(null);

    try {
      if (collecting) {
        await apiRequest(`/admin/games/${gameId}/confirm`, { method: "POST" });
        toast("Встреча подтверждена");
      } else if (step === 0) {
        await apiRequest(`/admin/games/${gameId}/start`, { method: "POST" });
        toast("Игра началась");
      } else if (step === 1) {
        await apiRequest(`/admin/games/${gameId}/finish`, {
          method: "POST",
          body: JSON.stringify({
            score: score.every(Boolean) ? score.map(Number) : undefined,
            finish_note: finishNote.trim() || undefined,
          }),
        });
        toast("Игра завершена");
      } else if (step === 2 && !archive) {
        await apiRequest("/admin/games/" + gameId + "/payment/start", {
          method: "POST",
          body: JSON.stringify(payment),
        });
        toast("Сбор оплат запущен");
      } else if (archive) {
        await apiRequest(`/admin/games/${gameId}/close`, { method: "POST" });
        toast("Игра закрыта в архив");
      }

      hapticNotification("success");
      closeDialog();
      await onRefresh();
    } catch (err: unknown) {
      hapticNotification("error");
      setModalError(err instanceof Error ? err.message : "Не удалось выполнить действие");
      await onRefresh();
    } finally {
      setLoading(false);
    }
  }

  const handleAddGuest = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = guestName.trim();
    if (!trimmed) {
      setModalError(byAccount ? "Укажите ID игрока" : "Укажите имя гостя");
      return;
    }
    setLoading(true);
    setModalError(null);
    try {
      await addParticipant(gameId, trimmed, byAccount);
      hapticNotification("success");
      toast(byAccount ? "Игрок добавлен в состав" : "Гость добавлен в состав");
      setGuestName("");
      closeDialog();
      await onRefresh();
    } catch (err: unknown) {
      hapticNotification("error");
      setModalError(err instanceof Error ? err.message : "Проверьте состав перед повторным добавлением");
      await onRefresh();
    } finally {
      setLoading(false);
    }
  };

  const handleCancelGame = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      setModalError("Укажите причину отмены");
      return;
    }
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/admin/games/${gameId}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: trimmed }),
      });
      hapticNotification("success");
      toast("Игра отменена");
      closeDialog();
      await onRefresh();
    } catch (err: unknown) {
      hapticNotification("error");
      setModalError(err instanceof Error ? err.message : "Не удалось отменить игру");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="panel stack controls">
      <button type="button" className="row between" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h3>Организатор</h3>
        <Arrow size={20} aria-hidden="true" />
      </button>

      <Disclosure open={open}>
        {actionError && <ErrorState>{actionError}</ErrorState>}
        {!collecting && <div className="phase" aria-label="Этапы матча">
          {PHASE_LABELS.map((label, i) => free && label === "Оплата" ? null : (
            <span key={label} className={gameStatus !== "cancelled" && step >= i ? "lime" : "muted"}>
              {label}
            </span>
          ))}
        </div>}
        {canManage && (
          <div className="stack">
            {overdue ? <p>Время начала прошло. Перенесите встречу или отмените её.</p> : <button
              className="btn primary"
              disabled={loading}
              onClick={() => (liveFinish && liveSummary?.can_open ? onLive() : openDialog("phase"))}
            >
              <transition.Icon size={18} aria-hidden="true" />
              {liveFinish && liveSummary?.can_open ? "Завершить в LIVE" : transition.label}
            </button>}
            {step === 0 && (
              <>
                {limits && <button className="btn secondary" disabled={loading} onClick={() => openDialog("edit")}>
                  {collecting ? "Время, площадка и места" : "Площадка и число мест"}
                </button>}
                <button className="btn secondary" disabled={loading} onClick={() => toggle("registration")}>
                  <RegistrationIcon size={18} aria-hidden="true" />
                  {closed ? "Возобновить запись" : "Закрыть запись"}
                </button>
                <button
                  className="btn secondary"
                  disabled={loading || (closed && !friendsAllowed)}
                  onClick={() => toggle("friends")}
                >
                  <Users size={18} aria-hidden="true" />
                  {friendsAllowed ? "Запретить друзей" : "Разрешить друзей"}
                </button>
              </>
            )}
            {canAdd && (
              <button className="btn secondary" disabled={loading} onClick={() => openDialog("guest")}>
                <UserPlus size={18} aria-hidden="true" />
                {liveSummary?.can_open ? "Добавить игрока или гостя" : "Добавить гостя"}
              </button>
            )}
            {game.is_owner && (
              <button className="btn secondary" disabled={loading} onClick={() => openDialog("organizers")}>
                <UserCog size={18} aria-hidden="true" /> Соорганизаторы · {capacity.label}
              </button>
            )}
            <button className="btn secondary" disabled={loading} onClick={onPublish}>
              <Send size={18} aria-hidden="true" /> Группы и доступ
            </button>
            {step <= 1 && (
              <button className="btn danger" disabled={loading} onClick={() => openDialog("cancel")}>
                <Ban size={18} aria-hidden="true" /> Отменить игру
              </button>
            )}
          </div>
        )}
      </Disclosure>

      {limits && dialog === "edit" && canManage && step === 0 && (
        <ModalSheet open onClose={() => !loading && closeDialog()} title={collecting ? "Время, площадка и места" : "Площадка и число мест"}>
          <form className="stack" onSubmit={saveDetails}>
            {collecting && <label className="field">Дата и время
              <input type="datetime-local" name="start" required defaultValue={local(Date.parse(game.start_at))} />
            </label>}
            {!game.club_id && <label className="field">Город
              <input name="city" defaultValue={game.city ?? ""} maxLength={limits.max_city_length} />
            </label>}
            <label className="field">Площадка
              <input name="venue" defaultValue={game.location?.title ?? ""} maxLength={limits.max_location_title_length}
                placeholder="Уточняется" />
            </label>
            {game.location && <small>Новое название заменит прежний адрес и координаты.</small>}
            <label className="field">Мест в основе
              <input name="capacity" type="number" min={minimumPlayers(game.kind, limits)} max={limits.max_players}
                placeholder={"До " + limits.max_players} defaultValue={game.flexible_capacity ? "" : game.max_players} />
            </label>
            <label className="field">Сколько нужно для игры
              <input name="target" type="number" min={minimumPlayers(game.kind, limits)} max={limits.max_players}
                defaultValue={game.target_players ?? ""} placeholder="По числу мест" />
            </label>
            {!isTraining(game.kind) && <details>
              <summary>Команды</summary>
              <label><input type="checkbox" name="teams" defaultChecked={game.team_format} /> Задать формат</label>
              <label className="field">Команд
                <input type="number" name="teams_count" required min={limits.min_teams} max={limits.max_teams}
                  defaultValue={game.teams_count} />
              </label>
              <label className="field">Игроков в команде
                <input type="number" name="players_per_team" required min={limits.min_players_per_team}
                  max={limits.max_players_per_team} defaultValue={game.players_per_team} />
              </label>
            </details>}
            <small>При изменении лимита состав и резерв пересчитаются по очереди.</small>
            {modalError && <ErrorState>{modalError}</ErrorState>}
            <button className="btn primary" disabled={loading}>Сохранить</button>
          </form>
        </ModalSheet>
      )}
      <ModalSheet
        open={canManage && dialog === "phase"}
        onClose={() => !loading && closeDialog()}
        title={transition?.title}
      >
        {modalError && <ErrorState>{modalError}</ErrorState>}
        {step === 0 ? (
          <>
            <p className="muted">{collecting
              ? "Состав и резерв сохранятся. Карточки в Telegram обновятся. Встреча начнётся в назначенное время."
              : "Состав зафиксируется. Запись и отмена участия станут недоступны."}</p>
            <button className="btn primary" disabled={loading} onClick={() => advance()}>
              <transition.Icon size={18} aria-hidden="true" />
              {collecting ? (loading ? "Подтверждаем…" : confirmLabel) : (loading ? "Запускаем…" : "Дать старт")}
            </button>
          </>
        ) : liveFinish ? (
          <p>Откройте табло LIVE и подтвердите итог встречи.</p>
        ) : step === 1 ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void advance();
            }}
          >
            {!isTraining(game.kind) && (
              <fieldset className="grid2">
                <legend>Счёт · по желанию</legend>
                {score.map((value, i) => (
                  <input key={i} type="number" min={0} max={999} inputMode="numeric" required={score.some(Boolean)}
                    placeholder={"Команда " + (i + 1)} aria-label={"Голы команды " + (i + 1)} value={value}
                    onChange={(e) => setScore(score.map((v, j) => j === i ? e.target.value : v))} />
                ))}
              </fieldset>
            )}
            <label className="field">
              Заметка · по желанию
              <textarea
                name="finish_note"
                rows={4}
                placeholder="Что запомнилось"
                maxLength={limits?.max_finish_note_length}
                value={finishNote}
                onChange={(e) => setFinishNote(e.target.value)}
              />
            </label>
            <button type="submit" className="btn primary" disabled={loading}>
              <Flag size={18} aria-hidden="true" />
              <span>{loading ? "Завершаем..." : "Завершить игру"}</span>
            </button>
          </form>
        ) : step === 2 && !archive ? (
          limits ? (
            <PaymentStart game={game} limits={limits} loading={loading} onStart={advance} />
          ) : (
            <ErrorState>Сначала загрузите настройки матча.</ErrorState>
          )
        ) : (
          <>
            <p className="muted">
              {free ? "Игра останется в истории." : "После закрытия состав зафиксируется. Осталось отметок об оплате — " + unpaidCount + "."}
            </p>
            <button type="button" className="btn primary" disabled={loading} onClick={() => advance()}>
              <Archive size={18} aria-hidden="true" />
              <span>{loading ? "Закрываем..." : "Закрыть в архив"}</span>
            </button>
          </>
        )}
      </ModalSheet>

      <ModalSheet
        open={canManage && canAdd && dialog === "guest"}
        onClose={() => !loading && closeDialog()}
        title={byAccount ? "Новый игрок" : "Новый гость"}
      >
        {modalError ? <ErrorState>{modalError}</ErrorState> : null}

        <form onSubmit={handleAddGuest}>
          {liveSummary?.can_open && (
            <label className="field">
              Участник
              <select
                value={byAccount ? "player" : "guest"}
                onChange={(e) => {
                  setByAccount(e.target.value === "player");
                  setGuestName("");
                }}
              >
                <option value="guest">Гость без аккаунта</option>
                <option value="player">Игрок с аккаунтом</option>
              </select>
            </label>
          )}
          <label className="field">
            {byAccount ? "ID аккаунта" : "Имя гостя"}
            <input
              type="text"
              name="guest_name"
              placeholder={byAccount ? "ID игрока" : "Например, Игорь"}
              pattern={byAccount ? "[0-9A-Fa-f]{24}" : undefined}
              maxLength={byAccount ? 24 : limits?.max_guest_name_length}
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              required
              autoFocus
            />
          </label>

          <button type="submit" className="btn primary" disabled={loading || !guestName.trim()}>
            <Plus size={18} aria-hidden="true" />
            <span>{loading ? "Добавляем..." : "Добавить в состав"}</span>
          </button>
        </form>
      </ModalSheet>

      <ModalSheet
        open={canManage && step <= 1 && dialog === "cancel"}
        onClose={() => !loading && closeDialog()}
        title="Отменить игру?"
      >
        {modalError ? <ErrorState>{modalError}</ErrorState> : null}

        <form onSubmit={handleCancelGame}>
          <label className="field">
            Причина отмены
            <input
              type="text"
              name="cancel_reason"
              placeholder="Например, поле закрыто из-за погоды"
              maxLength={limits?.max_cancel_reason_length}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              required
              autoFocus
            />
          </label>

          <button type="submit" className="btn danger" disabled={loading}>
            <Ban size={18} aria-hidden="true" />
            <span>{loading ? "Отменяем..." : "Отменить игру"}</span>
          </button>

          <button type="button" className="btn ghost" disabled={loading} onClick={() => closeDialog()}>
            Оставить игру
          </button>
        </form>
      </ModalSheet>

      <OrganizersModal
        isOpen={canManage && game.is_owner && dialog === "organizers"}
        onClose={closeDialog}
        gameId={gameId}
        createdBy={game.created_by}
        coOrganizers={coOrganizers}
        capacity={capacity}
        participants={participants}
        onRefresh={onRefresh}
      />
    </section>
  );
}
