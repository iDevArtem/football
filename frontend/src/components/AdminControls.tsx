// frontend/src/components/AdminControls.tsx
import { useEffect, useState } from "react";
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  DollarSign,
  Flag,
  Play,
  Send,
  Settings,
  UserPlus,
  Users,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useTelegram } from "../hooks/useTelegram";
import { OrganizersModal } from "./OrganizersModal";
import { Participant } from "./RosterList";

interface AdminControlsProps {
  gameId: string;
  gameStatus: string;
  friendsAllowed: boolean;
  hourlyRate?: number;
  initialDurationMinutes?: number;
  initialCardNumber?: string;
  initialRecipient?: string;
  isPublic?: boolean;
  isOwner?: boolean;
  inviteToken?: string;
  createdBy?: number | null;
  coOrganizers?: number[];
  participants?: Participant[];
  onRefresh: () => void | Promise<void>;
}

export function AdminControls({
  gameId,
  gameStatus,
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
  participants = [],
  onRefresh,
}: AdminControlsProps) {
  const { switchInlineQuery, showConfirm, hapticNotification } = useTelegram();

  const [loading, setLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [showGuestModal, setShowGuestModal] = useState(false);
  const [showOrganizersModal, setShowOrganizersModal] = useState(false);

  const [finishNote, setFinishNote] = useState("");
  const [guestName, setGuestName] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [friendError, setFriendError] = useState<string | null>(null);

  const [chats, setChats] = useState<{ chat_id: number; title: string }[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [selectedChats, setSelectedChats] = useState<number[]>([]);

  // Payment modal state
  const [durationInput, setDurationInput] = useState(String(initialDurationMinutes));
  const [cardNumber, setCardNumber] = useState(initialCardNumber);
  const [cardRecipient, setCardRecipient] = useState(initialRecipient);

  const parsedDuration = Number(durationInput);
  const isValidDuration =
    durationInput.trim() !== "" &&
    Number.isInteger(parsedDuration) &&
    parsedDuration >= 1 &&
    parsedDuration <= 600;
  const previewTotalCost = isValidDuration ? Math.round((parsedDuration / 60) * hourlyRate) : 0;

  useEffect(() => {
    setCardNumber(initialCardNumber || "");
    setCardRecipient(initialRecipient || "");
  }, [initialCardNumber, initialRecipient, gameId]);

  useEffect(() => {
    setActionError(null);
    setShareCopied(false);
    setFinishNote("");
    setCancelReason("");
    setGuestName("");
    setModalError(null);
    setFriendError(null);
  }, [gameId]);

  useEffect(() => {
    if (showPaymentModal) {
      setDurationInput(String(initialDurationMinutes || 90));
      setModalError(null);
    }
  }, [showPaymentModal, initialDurationMinutes]);

  useEffect(() => {
    if (showPublishModal) {
      setChatsLoading(true);
      setChatsError(null);
      setModalError(null);
      apiRequest<any[]>("/api/admin/chats")
        .then((data) => {
          setChats(data);
          setSelectedChats(data.map((c) => c.chat_id));
        })
        .catch((err: any) => {
          setChats([]);
          setSelectedChats([]);
          setChatsError(err?.message || "Не удалось загрузить список групп");
        })
        .finally(() => {
          setChatsLoading(false);
        });
    }
  }, [showPublishModal]);

  const handleStartGame = async () => {
    setLoading(true);
    setActionError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/start`, {
        method: "POST",
      });
      await onRefresh();
    } catch (err: any) {
      setActionError(err?.message || "Не удалось начать игру");
    } finally {
      setLoading(false);
    }
  };

  const handleFinishGame = async () => {
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/finish`, {
        method: "POST",
        body: JSON.stringify({ finish_note: finishNote.trim() || undefined }),
      });
      setShowFinishModal(false);
      await onRefresh();
    } catch (err: any) {
      setModalError(err?.message || "Не удалось завершить игру");
    } finally {
      setLoading(false);
    }
  };

  const handleClosePayment = async () => {
    const confirmed = await showConfirm("Завершить сбор оплат и перенести игру в архив?");
    if (!confirmed) return;
    setLoading(true);
    setActionError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/close`, {
        method: "POST",
      });
      await onRefresh();
    } catch (err: any) {
      setActionError(err?.message || "Не удалось закрыть сбор оплат");
    } finally {
      setLoading(false);
    }
  };

  const handleAddFriend = async () => {
    if (!guestName.trim()) return;
    setLoading(true);
    setFriendError(null);
    try {
      await apiRequest(`/api/games/${gameId}/friends`, {
        method: "POST",
        body: JSON.stringify({ friend_name: guestName.trim() }),
      });
      setGuestName("");
      setShowGuestModal(false);
      await onRefresh();
    } catch (err: any) {
      setFriendError(err?.message || "Не удалось добавить друга");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleFriends = async () => {
    setLoading(true);
    setActionError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/friends/toggle`, {
        method: "POST",
        body: JSON.stringify({ allowed: !friendsAllowed }),
      });
      await onRefresh();
    } catch (err: any) {
      setActionError(err?.message || "Не удалось изменить доступ для друзей");
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePublic = async () => {
    setLoading(true);
    setActionError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}`, {
        method: "PATCH",
        body: JSON.stringify({ is_public: !isPublic }),
      });
      hapticNotification("success");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setActionError(err?.message || "Не удалось изменить видимость игры");
    } finally {
      setLoading(false);
    }
  };

  const handleShareToChat = async () => {
    setActionError(null);
    const invoked = switchInlineQuery(`game_${gameId}`, ["groups", "users"]);
    if (invoked) return;

    const inviteSuffix = !isPublic && inviteToken ? `&invite=${encodeURIComponent(inviteToken)}` : "";
    const shareUrl = `${window.location.origin}/app?game_id=${gameId}${inviteSuffix}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      hapticNotification("success");
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      hapticNotification("error");
      setActionError(`Скопируйте ссылку вручную: ${shareUrl}`);
    }
  };

  const handleStartPayment = async () => {
    if (!isValidDuration) return;
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/payment/start`, {
        method: "POST",
        body: JSON.stringify({
          duration_minutes: parsedDuration,
          card_number: cardNumber.trim(),
          card_recipient: cardRecipient.trim(),
        }),
      });
      setShowPaymentModal(false);
      await onRefresh();
    } catch (err: any) {
      setModalError(err?.message || "Не удалось запустить сбор оплат");
    } finally {
      setLoading(false);
    }
  };

  const handleCancelGame = async () => {
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: cancelReason || "Игра отменена организатором" }),
      });
      setShowCancelModal(false);
      await onRefresh();
    } catch (err: any) {
      setModalError(err?.message || "Не удалось отменить игру");
    } finally {
      setLoading(false);
    }
  };

  const handlePublish = async () => {
    if (selectedChats.length === 0) return;
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/api/admin/games/${gameId}/publish`, {
        method: "POST",
        body: JSON.stringify({ chat_ids: selectedChats }),
      });
      setShowPublishModal(false);
      await onRefresh();
    } catch (err: any) {
      setModalError(err?.message || "Не удалось опубликовать игру в выбранные группы");
    } finally {
      setLoading(false);
    }
  };

  const isTerminal = gameStatus === "cancelled" || gameStatus === "closed";
  const isRegistrationOpen =
    gameStatus === "registration_open" || gameStatus === "friends_allowed" || gameStatus === "full";

  const canStartGame =
    gameStatus !== "game_started" &&
    gameStatus !== "finished" &&
    gameStatus !== "payment_collection" &&
    !isTerminal;

  return (
    <div className="bg-slate-900 border border-emerald-500/30 rounded-3xl p-5 mb-6 shadow-xl">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Settings className="w-4 h-4 text-emerald-400" />
          Панель организатора
        </h3>
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-semibold border border-emerald-500/20">
          {isOwner ? "Владелец" : "Со-организатор"}
        </span>
      </div>

      {actionError && (
        <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="break-all">{actionError}</span>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {/* Share in Chat (Inline / Link Copy) for non-terminal active statuses */}
        {!isTerminal && (
          <button
            onClick={handleShareToChat}
            disabled={loading}
            className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              shareCopied
                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20"
            }`}
          >
            {shareCopied ? (
              <>
                <Check className="w-3.5 h-3.5 shrink-0" />
                Ссылка скопирована
              </>
            ) : (
              "📤 Поделиться в чат"
            )}
          </button>
        )}

        {/* Public / Private Visibility Toggle */}
        <button
          onClick={handleTogglePublic}
          disabled={loading || isTerminal}
          className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
            isPublic
              ? "bg-sky-500/10 border-sky-500/30 text-sky-300 hover:bg-sky-500/20"
              : "bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
          }`}
          title={
            isPublic
              ? "Игра отображается в общей афише. Нажмите, чтобы сделать приватной"
              : "Игра скрыта из общей афиши. Нажмите, чтобы открыть для всех"
          }
        >
          {isPublic ? "🌐 Открытый сбор" : "🔒 Приватная"}
        </button>

        {/* Organizers Modal Trigger (Owner / Super-admin only) */}
        {isOwner && (
          <button
            onClick={() => setShowOrganizersModal(true)}
            disabled={loading}
            className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            👥 Организаторы
          </button>
        )}

        {/* Start Game Button (if not started) */}
        {canStartGame && (
          <button
            onClick={handleStartGame}
            disabled={loading}
            className="p-2.5 rounded-xl bg-teal-500/20 border border-teal-500/40 text-teal-300 hover:bg-teal-500/30 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            <Play className="w-3.5 h-3.5" />
            Начать игру
          </button>
        )}

        {/* Finish Game Button (when started or registration open) */}
        {gameStatus !== "finished" && gameStatus !== "payment_collection" && !isTerminal && (
          <button
            onClick={() => {
              setModalError(null);
              setShowFinishModal(true);
            }}
            disabled={loading}
            className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 hover:bg-amber-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            <Flag className="w-3.5 h-3.5" />
            Завершить
          </button>
        )}

        {/* Add Friend Button */}
        <button
          onClick={() => {
            setFriendError(null);
            setShowGuestModal(true);
          }}
          disabled={loading || !friendsAllowed || !isRegistrationOpen}
          className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
            friendsAllowed && isRegistrationOpen
              ? "bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700"
              : "bg-slate-900 border-slate-800 text-slate-500 cursor-not-allowed"
          }`}
          title={!friendsAllowed ? "Сначала откройте друзей" : undefined}
        >
          <UserPlus className={`w-3.5 h-3.5 ${friendsAllowed && isRegistrationOpen ? "text-amber-400" : "text-slate-600"}`} />
          + Друг
        </button>

        {/* Toggle Friends */}
        {gameStatus !== "game_started" &&
          gameStatus !== "finished" &&
          gameStatus !== "payment_collection" &&
          gameStatus !== "closed" && (
            <button
              onClick={handleToggleFriends}
              disabled={loading || gameStatus === "cancelled"}
              className={`p-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
                friendsAllowed
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20"
                  : "bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              {friendsAllowed ? "Закрыть друзей" : "Открыть друзей"}
            </button>
          )}

        {/* Start Payment (only available when game is finished) */}
        {gameStatus !== "payment_collection" && gameStatus !== "closed" && (
          <button
            onClick={() => setShowPaymentModal(true)}
            disabled={loading || gameStatus !== "finished"}
            className={`p-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
              gameStatus === "finished"
                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30 font-bold"
                : "bg-slate-900 border-slate-800 text-slate-500 cursor-not-allowed"
            }`}
            title={gameStatus !== "finished" ? "Сначала завершите игру" : undefined}
          >
            <DollarSign
              className={`w-3.5 h-3.5 ${gameStatus === "finished" ? "text-emerald-400" : "text-slate-600"}`}
            />
            Сбор оплат
          </button>
        )}

        {/* Close Payment */}
        {gameStatus === "payment_collection" && (
          <button
            onClick={handleClosePayment}
            disabled={loading}
            className="p-2.5 rounded-xl bg-teal-500/20 border border-teal-500/40 text-teal-300 hover:bg-teal-500/30 text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Закрыть сбор
          </button>
        )}

        {/* Publish */}
        <button
          onClick={() => setShowPublishModal(true)}
          disabled={loading || isTerminal}
          className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
        >
          <Send className="w-3.5 h-3.5 text-sky-400" />
          Разослать
        </button>

        {/* Cancel */}
        <button
          onClick={() => {
            setModalError(null);
            setShowCancelModal(true);
          }}
          disabled={loading || isTerminal}
          className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 disabled:opacity-50 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
        >
          <Ban className="w-3.5 h-3.5" />
          Отменить
        </button>
      </div>

      {/* Organizers Modal */}
      <OrganizersModal
        isOpen={showOrganizersModal}
        onClose={() => setShowOrganizersModal(false)}
        gameId={gameId}
        createdBy={createdBy}
        coOrganizers={coOrganizers}
        participants={participants}
        onRefresh={onRefresh}
      />

      {/* Friend Modal */}
      {showGuestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl">
            <h4 className="text-base font-bold text-white mb-2">Добавить друга</h4>
            <p className="text-xs text-slate-400 mb-4">
              Введите имя друга для добавления в состав:
            </p>
            {friendError && (
              <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                {friendError}
              </div>
            )}
            <div className="space-y-3 mb-5">
              <input
                type="text"
                placeholder="Имя друга (например, Игорь)"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                autoFocus
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setShowGuestModal(false);
                  setFriendError(null);
                }}
                className="py-2.5 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold hover:text-white"
              >
                Отмена
              </button>
              <button
                onClick={handleAddFriend}
                disabled={loading || !guestName.trim()}
                className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold transition"
              >
                {loading ? "Добавляем..." : "Добавить"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Finish Game Modal */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl">
            <h4 className="text-base font-bold text-white mb-2">Завершение игры</h4>
            <p className="text-xs text-slate-400 mb-4">
              Укажите итоги матча (счёт, яркие моменты). Фотоотчёт можно отправить боту в Telegram.
            </p>
            {modalError && (
              <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                {modalError}
              </div>
            )}
            <textarea
              placeholder="Счёт матча, победители или комментарий..."
              value={finishNote}
              onChange={(e) => setFinishNote(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-amber-500 mb-4 h-24 resize-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setShowFinishModal(false);
                  setModalError(null);
                }}
                className="py-2.5 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold hover:text-white"
              >
                Отмена
              </button>
              <button
                onClick={handleFinishGame}
                disabled={loading}
                className="py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition"
              >
                {loading ? "Завершаем..." : "Завершить игру"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Modal with Card Details */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl">
            <h4 className="text-base font-bold text-white mb-2">Запуск сбора оплат</h4>
            <p className="text-xs text-slate-400 mb-4">
              Укажите фактическую длительность в минутах и проверьте реквизиты карты:
            </p>
            {modalError && (
              <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                {modalError}
              </div>
            )}

            {/* Duration Input */}
            <div className="mb-4">
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Длительность игры (в минутах):
              </label>
              <input
                type="number"
                min={1}
                max={600}
                step={1}
                placeholder="90"
                value={durationInput}
                onChange={(e) => setDurationInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              {isValidDuration ? (
                <p className="text-[11px] text-emerald-400 mt-1">
                  Аренда поля: <strong>{previewTotalCost} грн</strong> ({hourlyRate} грн/час)
                </p>
              ) : (
                <p className="text-[11px] text-red-400 mt-1">
                  Введите целое число от 1 до 600 минут
                </p>
              )}
            </div>

            {/* Card Inputs */}
            <div className="space-y-3 mb-5">
              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Номер банковской карты:
                </label>
                <input
                  type="text"
                  placeholder="4441 1111 2222 3333"
                  value={cardNumber}
                  onChange={(e) => setCardNumber(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Имя получателя (опционально):
                </label>
                <input
                  type="text"
                  placeholder="Иван И."
                  value={cardRecipient}
                  onChange={(e) => setCardRecipient(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setShowPaymentModal(false);
                  setModalError(null);
                }}
                className="py-2.5 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold hover:text-white"
              >
                Отмена
              </button>
              <button
                onClick={handleStartPayment}
                disabled={loading || !isValidDuration}
                className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition"
              >
                {loading ? "Запуск..." : "Запустить сбор"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Publish Modal */}
      {showPublishModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl">
            <h4 className="text-base font-bold text-white mb-2">Публикация в Telegram-группы</h4>
            <p className="text-xs text-slate-400 mb-4">
              Бот отправит или обновит карточку игры с кнопками в выбранных группах:
            </p>
            {(modalError || chatsError) && (
              <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                {modalError || chatsError}
              </div>
            )}

            {chatsLoading ? (
              <div className="py-6 text-center text-xs text-slate-400 mb-4">
                Загружаем доступные чаты...
              </div>
            ) : chats.length === 0 ? (
              <div className="p-3.5 rounded-2xl bg-slate-800/60 border border-slate-700/80 space-y-2 mb-5">
                <p className="text-xs font-semibold text-slate-200">
                  Нет доступных групп с ботом
                </p>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Используйте кнопку{" "}
                  <strong className="text-emerald-400">«📤 Поделиться в чат»</strong>, чтобы отправить интерактивную карточку игры в любой чат или личку — добавлять бота в группу для этого не нужно.
                </p>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Если нужны автоматические уведомления в чате и приём фотоотчётов — добавьте бота как обычного участника в нужную группу.
                </p>
              </div>
            ) : (
              <div className="space-y-2 mb-5 max-h-48 overflow-y-auto pr-1">
                {chats.map((c) => {
                  const isSelected = selectedChats.includes(c.chat_id);
                  return (
                    <div
                      key={c.chat_id}
                      onClick={() => {
                        if (isSelected) {
                          setSelectedChats(selectedChats.filter((id) => id !== c.chat_id));
                        } else {
                          setSelectedChats([...selectedChats, c.chat_id]);
                        }
                      }}
                      className={`p-2.5 rounded-xl border cursor-pointer text-xs flex items-center justify-between transition ${
                        isSelected
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                          : "bg-slate-800/60 border-slate-700/60 text-slate-300"
                      }`}
                    >
                      <span className="font-medium truncate">{c.title}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setShowPublishModal(false);
                  setModalError(null);
                }}
                className="py-2.5 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold hover:text-white"
              >
                Отмена
              </button>
              {chats.length === 0 && !isTerminal ? (
                <button
                  onClick={() => {
                    setShowPublishModal(false);
                    handleShareToChat();
                  }}
                  className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition"
                >
                  📤 Поделиться в чат
                </button>
              ) : (
                <button
                  onClick={handlePublish}
                  disabled={loading || selectedChats.length === 0}
                  className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition"
                >
                  {loading ? "Отправка..." : "Опубликовать"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cancel Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl">
            <h4 className="text-base font-bold text-white mb-2">Отмена игры</h4>
            <p className="text-xs text-slate-400 mb-4">
              Укажите причину отмены игры (будет видно в сообщении группы):
            </p>
            {modalError && (
              <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                {modalError}
              </div>
            )}
            <input
              type="text"
              placeholder="Причина (например, плохая погода)"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-red-500 mb-4"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setShowCancelModal(false);
                  setModalError(null);
                }}
                className="py-2.5 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold hover:text-white"
              >
                Назад
              </button>
              <button
                onClick={handleCancelGame}
                disabled={loading}
                className="py-2.5 rounded-xl bg-red-500 hover:bg-red-400 text-white text-xs font-bold"
              >
                {loading ? "Отмена..." : "Подтвердить"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
