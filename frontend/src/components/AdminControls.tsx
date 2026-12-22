// frontend/src/components/AdminControls.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Archive,
  Ban,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  Flag,
  Globe,
  LockKeyhole,
  LockOpen,
  Play,
  Plus,
  Send,
  UserCog,
  UserPlus,
  Users,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useTelegram } from "../hooks/useTelegram";
import type { FieldLimits, GameParticipant, StartPaymentRequest } from "../types/domain";
import { copyToClipboard } from "../utils/clipboard";
import { shareOrOpenTelegram } from "../utils/pwa";
import { calculateMatchCost } from "../utils/createGame";
import { cardNumberError, initialExclusions, isPlaying, paymentReview } from "../utils/payment";
import { coOrganizerCapacity } from "../utils/organizers";
import { OrganizersModal } from "./OrganizersModal";
import { ModalSheet } from "./ui/ModalSheet";
import { useToast } from "./ui/ToastContext";

export interface AdminControlsProps {
  limits?: FieldLimits;
  gameId: string;
  gameTitle?: string;
  liveSummary?: import("../types/live").LiveSummary;
  gameStatus: string;
  friendsAllowed: boolean;
  hourlyRate?: number;
  initialDurationMinutes?: number;
  initialCardNumber?: string;
  initialRecipient?: string;
  isPublic?: boolean;
  isOwner?: boolean;
  inviteToken?: string;
  createdBy?: string | null;
  coOrganizers?: string[];
  coOrganizerLimit: number | undefined;
  participants?: GameParticipant[];
  onRefresh: () => void | Promise<void>;
}

const PHASE_LABELS = ["Запись", "Игра", "Итоги", "Оплата", "Архив"] as const;

function resolvePhaseStep(status: string): number {
  if (status === "game_started") return 1;
  if (status === "finished") return 2;
  if (status === "payment_collection") return 3;
  if (status === "closed") return 4;
  return 0;
}

export function AdminControls({
  limits,
  gameId,
  gameTitle,
  gameStatus,
  liveSummary,
  friendsAllowed,
  hourlyRate = 600,
  initialDurationMinutes = 90,
  initialCardNumber = "",
  initialRecipient = "",
  isPublic = false,
  isOwner = false,
  inviteToken,
  createdBy = null,
  coOrganizers = [],
  coOrganizerLimit,
  participants = [],
  onRefresh,
}: AdminControlsProps) {
  const { isTma, switchInlineQuery, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const capacity = coOrganizerCapacity(coOrganizers.length, coOrganizerLimit);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [stepModalOpen, setStepModalOpen] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showGuestModal, setShowGuestModal] = useState(false);
  const [showOrganizersModal, setShowOrganizersModal] = useState(false);

  const [finishNote, setFinishNote] = useState("");
  const [guestName, setGuestName] = useState("");
  const [byAccount, setByAccount] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);

  // Publish modal state
  const [chats, setChats] = useState<{ chat_id: number; title: string }[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [selectedChats, setSelectedChats] = useState<number[]>([]);

  // Payment start modal state
  const [durationInput, setDurationInput] = useState(
    String(initialDurationMinutes)
  );
  const [rateInput, setRateInput] = useState(String(hourlyRate));
  const [cardNumber, setCardNumber] = useState(initialCardNumber);
  const [cardRecipient, setCardRecipient] = useState(initialRecipient);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);

  const [reviewedRoster, setReviewedRoster] = useState("");
  const activeParticipants = useMemo(
    () =>
      participants.filter(
        (p) => p.status === "confirmed" || p.status === "reserve"
      ),
    [participants]
  );

  const review = paymentReview(activeParticipants);
  const rosterKey = JSON.stringify(review);
  const rosterChanged = reviewedRoster !== rosterKey;

  useEffect(() => {
    setStepModalOpen(false);
    setModalError(null);
  }, [gameStatus]);

  useEffect(() => {
    setCardNumber(initialCardNumber || "");
    setCardRecipient(initialRecipient || "");
  }, [initialCardNumber, initialRecipient, gameId]);

  useEffect(() => {
    setActionError(null);
    setFinishNote("");
    setCancelReason("");
    setGuestName("");
    setModalError(null);
    setStepModalOpen(false);
    setShowPublishModal(false);
    setShowCancelModal(false);
    setShowGuestModal(false);
    setShowOrganizersModal(false);
  }, [gameId]);

  const step = resolvePhaseStep(gameStatus);
  const isTerminal = gameStatus === "cancelled" || gameStatus === "closed";

  const parsedDuration = Number(durationInput);
  const isValidDuration =
    durationInput.trim() !== "" &&
    Number.isInteger(parsedDuration) &&
    parsedDuration >= limits?.min_payment_minutes &&
    parsedDuration <= limits?.max_payment_minutes;

  const parsedRate = Number(rateInput);
  const isValidRate =
    rateInput.trim() !== "" &&
    Number.isInteger(parsedRate) &&
    parsedRate >= limits?.min_hourly_rate &&
    parsedRate <= limits?.max_hourly_rate;

  const excludedSet = useMemo(() => new Set(excludedIds), [excludedIds]);
  const playingCount = activeParticipants.filter(
    (p) => !excludedSet.has(p.id)
  ).length;

  const { totalRent: previewTotalCost, perPlayer: previewPerPlayer } =
    calculateMatchCost(parsedRate, parsedDuration, playingCount);

  const unpaidCount = participants.filter(
    (p) => isPlaying(p) && p.payment_status !== "paid"
  ).length;

  const openStepModal = () => {
    setModalError(null);
    if (step === 2) {
      setReviewedRoster(rosterKey);
      setDurationInput(String(initialDurationMinutes || 90));
      setRateInput(String(hourlyRate ?? 600));
      setExcludedIds(initialExclusions(activeParticipants, liveSummary?.played));
    }
    setStepModalOpen(true);
  };

  useEffect(() => {
    if (!showPublishModal || !limits) return;
    let cancelled = false;
    setChatsLoading(true);
    setChatsError(null);
    setModalError(null);

    apiRequest<{ chat_id: number; title: string }[]>("/admin/chats")
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setChats(list);
        setSelectedChats(list.length <= limits.max_publish_chats ? list.map((c) => c.chat_id) : []);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setChats([]);
        setSelectedChats([]);
        setChatsError(err?.message || "Не удалось загрузить список групп");
      })
      .finally(() => {
        if (!cancelled) setChatsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showPublishModal, limits]);

  const shareUrl = useMemo(() => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const inviteSuffix =
      !isPublic && inviteToken
        ? `&invite=${encodeURIComponent(inviteToken)}`
        : "";
    return `${origin}/app?game_id=${gameId}${inviteSuffix}`;
  }, [gameId, isPublic, inviteToken]);

  const handleToggleRegistration = async () => {
    setLoading(true);
    setActionError(null);
    const shouldClose = gameStatus !== "registration_closed";
    try {
      await apiRequest(`/admin/games/${gameId}/registration/toggle`, {
        method: "POST",
        body: JSON.stringify({ closed: shouldClose }),
      });
      hapticNotification("success");
      toast(shouldClose ? "Запись закрыта" : "Запись возобновлена");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setActionError(err?.message || "Не удалось переключить запись");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleFriends = async () => {
    setLoading(true);
    setActionError(null);
    const nextAllowed = !friendsAllowed;
    try {
      await apiRequest(`/admin/games/${gameId}/friends/toggle`, {
        method: "POST",
        body: JSON.stringify({ allowed: nextAllowed }),
      });
      hapticNotification("success");
      toast(nextAllowed ? "Друзья разрешены" : "Друзья запрещены");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setActionError(err?.message || "Не удалось изменить доступ для друзей");
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePublic = async () => {
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/admin/games/${gameId}`, {
        method: "PATCH",
        body: JSON.stringify({ is_public: !isPublic }),
      });
      hapticNotification("success");
      toast(!isPublic ? "Матч открыт в афише" : "Матч скрыт из афиши");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Не удалось изменить видимость игры");
    } finally {
      setLoading(false);
    }
  };

  const handleStepSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setModalError(null);

    try {
      if (step === 0) {
        await apiRequest(`/admin/games/${gameId}/start`, { method: "POST" });
        toast("Матч начался");
      } else if (step === 1) {
        await apiRequest(`/admin/games/${gameId}/finish`, {
          method: "POST",
          body: JSON.stringify({
            finish_note: finishNote.trim() || undefined,
          }),
        });
        toast("Игра завершена");
      } else if (step === 2) {
        if (!limits || !isValidDuration || !isValidRate) {
          setModalError("Проверьте длительность и ставку аренды");
          setLoading(false);
          return;
        }
        const cardError = cardNumberError(cardNumber, limits);
        if (cardError) {
          setModalError(cardError);
          return;
        }
        if (rosterChanged) return;
        if (playingCount <= 0) {
          setModalError("Должен остаться хотя бы один играющий участник");
          setLoading(false);
          return;
        }

        await apiRequest(`/admin/games/${gameId}/payment/start`, {
          method: "POST",
          body: JSON.stringify({
            duration_minutes: parsedDuration,
            hourly_rate: parsedRate,
            card_number: cardNumber.trim(),
            card_recipient: cardRecipient.trim(),
            ...review,
            excluded_participant_ids: excludedIds,
          } satisfies StartPaymentRequest),
        });
        toast("Сбор оплат запущен");
      } else if (step === 3) {
        await apiRequest(`/admin/games/${gameId}/close`, { method: "POST" });
        toast("Матч закрыт в архив");
      }

      hapticNotification("success");
      setStepModalOpen(false);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Не удалось выполнить действие");
      await onRefresh();
    } finally {
      setLoading(false);
    }
  };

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
      await apiRequest(`/admin/games/${gameId}/participants` + (byAccount ? "" : "/guest"), {
        method: "POST",
        body: JSON.stringify({ [byAccount ? "user_id" : "display_name"]: trimmed, status: "confirmed" }),
      });
      hapticNotification("success");
      toast(byAccount ? "Игрок добавлен в состав" : "Гость добавлен в состав");
      setGuestName("");
      setShowGuestModal(false);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Проверьте состав перед повторным добавлением");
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
      toast("Матч отменён");
      setShowCancelModal(false);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Не удалось отменить игру");
    } finally {
      setLoading(false);
    }
  };

  const handlePublishChats = async () => {
    if (!limits || !selectedChats.length || selectedChats.length > limits.max_publish_chats) return;
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/admin/games/${gameId}/publish`, {
        method: "POST",
        body: JSON.stringify({ chat_ids: selectedChats }),
      });
      hapticNotification("success");
      toast("Карточка отправлена в Telegram");
      setShowPublishModal(false);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(
        err?.message || "Не удалось опубликовать игру в выбранные группы"
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCopyShareLink = async () => {
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      hapticNotification("success");
      toast("Ссылка скопирована");
    } else {
      hapticNotification("error");
      setModalError(`Скопируйте ссылку вручную: ${shareUrl}`);
    }
  };

  const handleInlineShare = async () => {
    if (isTma && switchInlineQuery(`game_${gameId}`, ["groups", "users"])) {
      return;
    }
    const text = gameTitle ? `${gameTitle}` : "Приглашение на матч";
    const tgShareUrl = `https://t.me/share/url?url=${encodeURIComponent(
      shareUrl
    )}&text=${encodeURIComponent(text)}`;
    const outcome = await shareOrOpenTelegram({
      title: text,
      text,
      url: shareUrl,
      tgShareUrl,
      isTma,
      copyToClipboard,
    });
    if (outcome === "copied") {
      hapticNotification("success");
      toast("Ссылка скопирована");
    }
  };

  const toggleExcluded = (id: string) => {
    setExcludedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const primaryPhaseConfig = [
    { label: "Начать матч", Icon: Play },
    { label: "Завершить матч", Icon: Flag },
    { label: "Начать сбор оплат", Icon: CreditCard },
    { label: "Закрыть в архив", Icon: Archive },
  ][step];

  return (
    <section className="panel stack controls">
      <button
        type="button"
        className="row between"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <h3>Организатор</h3>
        {open ? (
          <ChevronUp
            size={20}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
        ) : (
          <ChevronDown
            size={20}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
        )}
      </button>

      {open ? (
        <>
          {actionError ? (
            <p className="red" role="alert">
              {actionError}
            </p>
          ) : null}

          <div className="phase" aria-label="Этапы матча">
            {PHASE_LABELS.map((label, i) => (
              <span
                key={label}
                className={
                  gameStatus !== "cancelled" && step >= i ? "lime" : "muted"
                }
              >
                {label}
              </span>
            ))}
          </div>

          {!isTerminal && primaryPhaseConfig ? (
            <button
              type="button"
              className="btn primary"
              disabled={loading}
              onClick={openStepModal}
            >
              <primaryPhaseConfig.Icon
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{primaryPhaseConfig.label}</span>
            </button>
          ) : null}

          {!isTerminal && step === 0 ? (
            <div className="stack">
              <button
                type="button"
                className="btn secondary"
                disabled={loading}
                onClick={handleToggleRegistration}
              >
                {gameStatus === "registration_closed" ? (
                  <LockOpen
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                ) : (
                  <LockKeyhole
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {gameStatus === "registration_closed"
                    ? "Возобновить запись"
                    : "Закрыть запись"}
                </span>
              </button>

              <button
                type="button"
                className="btn secondary"
                disabled={
                  loading ||
                  (gameStatus === "registration_closed" && !friendsAllowed)
                }
                onClick={handleToggleFriends}
              >
                <Users
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>
                  {friendsAllowed ? "Запретить друзей" : "Разрешить друзей"}
                </span>
              </button>

            </div>
          ) : null}

          {!isTerminal && (step === 0 || (step === 1 && liveSummary?.can_open)) ? (
            <div className="stack">
              <button
                type="button"
                className="btn secondary"
                disabled={loading}
                onClick={() => {
                  setModalError(null);
                  setGuestName("");
                  setByAccount(false);
                  setShowGuestModal(true);
                }}
              >
                <UserPlus
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>{liveSummary?.can_open ? "Добавить игрока или гостя" : "Добавить гостя"}</span>
              </button>
            </div>
          ) : null}

          {!isTerminal ? (
            <div className="stack">
              {isOwner ? (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={loading}
                  onClick={() => setShowOrganizersModal(true)}
                >
                  <UserCog
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Соорганизаторы · {capacity.label}</span>
                </button>
              ) : null}

              <button
                type="button"
                className="btn secondary"
                disabled={loading}
                onClick={() => setShowPublishModal(true)}
              >
                <Send
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Отправить в Telegram</span>
              </button>

              {step <= 1 ? (
                <button
                  type="button"
                  className="btn danger"
                  disabled={loading}
                  onClick={() => {
                    setModalError(null);
                    setCancelReason("");
                    setShowCancelModal(true);
                  }}
                >
                  <Ban
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Отменить матч</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Phase Transition Modal */}
      <ModalSheet
        open={stepModalOpen}
        onClose={() => {
          if (!loading) setStepModalOpen(false);
        }}
        title={
          step === 0
            ? "Начать матч?"
            : step === 1
              ? "Финальный свисток"
              : step === 2
                ? "Расчёт аренды"
                : "Закрыть матч?"
        }
      >
        {modalError ? (
          <p className="red" role="alert">
            {modalError}
          </p>
        ) : null}

        {step === 0 ? (
          <>
            <p className="muted">
              Состав зафиксируется. Запись и отмена участия станут недоступны.
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={loading}
              onClick={() => void handleStepSubmit()}
            >
              <Play
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{loading ? "Запускаем..." : "Дать старт"}</span>
            </button>
          </>
        ) : step === 1 && ["running","paused","break_time","review"].includes(liveSummary?.state) ? (
          <p>Откройте табло LIVE и подтвердите итог встречи.</p>
        ) : step === 1 ? (
          <form onSubmit={handleStepSubmit}>
            <label className="field">
              Итоги матча
              <textarea
                name="finish_note"
                rows={4}
                placeholder="Счёт или заметка"
                maxLength={limits?.max_finish_note_length}
                value={finishNote}
                onChange={(e) => setFinishNote(e.target.value)}
                autoFocus
              />
            </label>
            <button type="submit" className="btn primary" disabled={loading}>
              <Flag
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{loading ? "Завершаем..." : "Завершить матч"}</span>
            </button>
          </form>
        ) : step === 2 ? (
          <form onSubmit={handleStepSubmit}>
            <div className="grid2">
              <label className="field">
                Длительность, мин
                <input
                  type="number"
                  name="duration_minutes"
                  min={limits?.min_payment_minutes}
                  max={limits?.max_payment_minutes}
                  step={1}
                  value={durationInput}
                  onChange={(e) => setDurationInput(e.target.value)}
                  required
                />
              </label>

              <label className="field">
                Аренда, ₴ / час
                <input
                  type="number"
                  name="hourly_rate"
                  min={limits?.min_hourly_rate}
                  max={limits?.max_hourly_rate}
                  step={1}
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  required
                />
              </label>
            </div>

            <label className="field">
              Номер карты
              <input
                type="text"
                name="card_number"
                inputMode="numeric"
                maxLength={limits?.max_card_length}
                placeholder="0000 0000 0000 0000"
                value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)}
              />
            </label>

            <label className="field">
              Получатель
              <input
                type="text"
                name="card_recipient"
                maxLength={limits?.max_recipient_length}
                placeholder="Имя получателя"
                value={cardRecipient}
                onChange={(e) => setCardRecipient(e.target.value)}
              />
            </label>

            {rosterChanged ? (
              <p role="alert">Состав изменился. Откройте сбор оплат заново и проверьте список.</p>
            ) : activeParticipants.length === 0 ? (
              <p role="alert">В составе нет участников для сбора оплат.</p>
            ) : null}
            {activeParticipants.length > 0 ? (
              <div className="stack">
                <span className="muted">
                  Не играли (исключить из расчёта):
                </span>
                <div className="brief stack">
                  {activeParticipants.map((p) => (
                    <label key={p.id} className="row">
                      <input
                        type="checkbox"
                        checked={excludedSet.has(p.id)}
                        onChange={() => toggleExcluded(p.id)}
                      />
                      <span>
                        {p.display_name}{" "}
                        <small className="muted">
                          ({p.status === "reserve" ? "резерв" : "основа"})
                          {liveSummary?.played?.includes(p.id) ? (p.status === "reserve" ? " · играл из резерва" : " · играл")
                            : liveSummary?.attendance?.[p.id] === "absent" ? " · отсутствовал"
                            : liveSummary?.attendance?.[p.id] === "present" ? " · пришёл, выход не записан" : ""}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            <p className="muted">
              {isValidDuration && isValidRate
                ? `Аренда: ${previewTotalCost} ₴ · ${playingCount} чел. · ${previewPerPlayer} ₴ / чел. · Разница округления ${previewPerPlayer * playingCount - previewTotalCost} ₴`
                : "Проверьте длительность и ставку аренды"}
            </p>

            <button
              type="submit"
              className="btn primary"
              disabled={loading || !isValidDuration || !isValidRate || rosterChanged || !playingCount}
            >
              <CreditCard
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{loading ? "Запуск..." : "Начать сбор оплат"}</span>
            </button>
          </form>
        ) : (
          <>
            <p className="muted">
              В архиве нельзя менять состав и оплаты. Осталось отметок об
              оплате — {unpaidCount}.
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={loading}
              onClick={() => void handleStepSubmit()}
            >
              <Archive
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{loading ? "Закрываем..." : "Закрыть в архив"}</span>
            </button>
          </>
        )}
      </ModalSheet>

      {/* Add Guest Modal */}
      <ModalSheet
        open={showGuestModal}
        onClose={() => {
          if (!loading) setShowGuestModal(false);
        }}
        title={byAccount ? "Новый игрок" : "Новый гость"}
      >
        {modalError ? (
          <p className="red" role="alert">
            {modalError}
          </p>
        ) : null}

        <form onSubmit={handleAddGuest}>
          {liveSummary?.can_open && <label className="field">
            Участник
            <select value={byAccount ? "player" : "guest"} onChange={e => {
              setByAccount(e.target.value === "player");
              setGuestName("");
            }}>
              <option value="guest">Гость без аккаунта</option>
              <option value="player">Игрок с аккаунтом</option>
            </select>
          </label>}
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

          <button
            type="submit"
            className="btn primary"
            disabled={loading || !guestName.trim()}
          >
            <Plus
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>{loading ? "Добавляем..." : "Добавить в состав"}</span>
          </button>
        </form>
      </ModalSheet>

      {/* Cancel Game Modal */}
      <ModalSheet
        open={showCancelModal}
        onClose={() => {
          if (!loading) setShowCancelModal(false);
        }}
        title="Отменить игру?"
      >
        {modalError ? (
          <p className="red" role="alert">
            {modalError}
          </p>
        ) : null}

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
            <Ban
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>{loading ? "Отменяем..." : "Отменить игру"}</span>
          </button>

          <button
            type="button"
            className="btn ghost"
            disabled={loading}
            onClick={() => setShowCancelModal(false)}
          >
            Оставить игру
          </button>
        </form>
      </ModalSheet>

      {/* Telegram Publish & Share Modal */}
      <ModalSheet
        open={showPublishModal}
        onClose={() => {
          if (!loading) setShowPublishModal(false);
        }}
        title="Отправить в Telegram"
      >
        {(modalError || chatsError) ? (
          <p className="red" role="alert">
            {modalError || chatsError}
          </p>
        ) : null}

        <div className="stack">
          <button
            type="button"
            className="btn secondary"
            disabled={loading}
            onClick={handleInlineShare}
          >
            <Send
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>Отправить через Telegram</span>
          </button>

          <button
            type="button"
            className="btn secondary"
            disabled={loading}
            onClick={handleCopyShareLink}
          >
            <Copy
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>Скопировать ссылку-приглашение</span>
          </button>

          <button
            type="button"
            className="btn ghost"
            disabled={loading}
            onClick={handleTogglePublic}
          >
            <Globe
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>
              {isPublic
                ? "Открытый сбор (скрыть из афиши)"
                : "Приватная игра (показать в афише)"}
            </span>
          </button>
        </div>

        <div className="stack">
          <h3>Группы с ботом</h3>
          {chatsLoading ? (
            <div className="quiet">Загружаем доступные чаты...</div>
          ) : chats.length === 0 ? (
            <div className="quiet">
              Нет подключённых групп с ботом. Используйте кнопку «Отправить
              через Telegram» или ссылку-приглашение.
            </div>
          ) : (
            <>
              {chats.length > limits?.max_publish_chats && (
                <p className="quiet">Можно выбрать до {limits.max_publish_chats} чатов за раз.</p>
              )}
              <div className="brief stack">
                {chats.map((chat) => {
                  const checked = selectedChats.includes(chat.chat_id);
                  return (
                    <label key={chat.chat_id} className="row">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selectedChats.length >= limits?.max_publish_chats}
                        onChange={() => {
                          setSelectedChats((prev) =>
                            checked
                              ? prev.filter((id) => id !== chat.chat_id)
                              : [...prev, chat.chat_id]
                          );
                        }}
                      />
                      <span>{chat.title}</span>
                    </label>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn primary"
                disabled={loading || !limits || selectedChats.length === 0 || selectedChats.length > limits.max_publish_chats}
                onClick={handlePublishChats}
              >
                <Send
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>
                  {loading ? "Отправка..." : "Опубликовать в выбранные"}
                </span>
              </button>
            </>
          )}
        </div>
      </ModalSheet>

      <OrganizersModal
        isOpen={showOrganizersModal}
        onClose={() => setShowOrganizersModal(false)}
        gameId={gameId}
        createdBy={createdBy}
        coOrganizers={coOrganizers}
        capacity={capacity}
        participants={participants}
        onRefresh={onRefresh}
      />
    </section>
  );
}
