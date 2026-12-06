// frontend/src/components/CreateGameModal.tsx
import React, { useEffect, useState } from "react";
import { Calendar, Globe, Lock, PlusCircle, X } from "lucide-react";
import { apiRequest } from "../api/client";
import { useTelegram } from "../hooks/useTelegram";

interface CreateGameModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (gameId: string) => void | Promise<void>;
}

function getDefaultDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function CreateGameModal({ isOpen, onClose, onCreated }: CreateGameModalProps) {
  const { hapticNotification } = useTelegram();

  const [title, setTitle] = useState("⚽ Футбол 5х5");
  const [date, setDate] = useState(getDefaultDate);
  const [time, setTime] = useState("19:00");
  const [maxPlayers, setMaxPlayers] = useState("15");
  const [hourlyRate, setHourlyRate] = useState("600");
  const [durationMinutes, setDurationMinutes] = useState("90");
  const [friendsOpenAfterHours, setFriendsOpenAfterHours] = useState("6");
  const [isPublic, setIsPublic] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTitle("⚽ Футбол 5х5");
      setDate(getDefaultDate());
      setTime("19:00");
      setMaxPlayers("15");
      setHourlyRate("600");
      setDurationMinutes("90");
      setFriendsOpenAfterHours("6");
      setIsPublic(false);
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Введите название игры");
      return;
    }

    if (!date || !time) {
      setError("Укажите дату и время начала матча");
      return;
    }

    const startDate = new Date(`${date}T${time}:00`);
    if (Number.isNaN(startDate.getTime())) {
      setError("Некорректная дата или время");
      return;
    }

    if (startDate.getTime() <= Date.now()) {
      setError("Нельзя создать игру в прошлом");
      return;
    }

    const parsedMaxPlayers = Number(maxPlayers);
    const parsedHourlyRate = Number(hourlyRate);
    const parsedDuration = Number(durationMinutes);
    const parsedFriendsHours = Number(friendsOpenAfterHours);

    if (!Number.isInteger(parsedMaxPlayers) || parsedMaxPlayers < 2 || parsedMaxPlayers > 100) {
      setError("Лимит игроков должен быть целым числом от 2 до 100");
      return;
    }
    if (!Number.isInteger(parsedHourlyRate) || parsedHourlyRate < 0) {
      setError("Ставка за час должна быть неотрицательным целым числом");
      return;
    }
    if (!Number.isInteger(parsedDuration) || parsedDuration < 1 || parsedDuration > 600) {
      setError("Длительность должна быть от 1 до 600 минут");
      return;
    }
    if (!Number.isInteger(parsedFriendsHours) || parsedFriendsHours < 0 || parsedFriendsHours > 168) {
      setError("Задержка открытия друзей должна быть от 0 до 168 часов");
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ id: string; status: string }>("/api/admin/games", {
        method: "POST",
        body: JSON.stringify({
          title: trimmedTitle,
          start_at: startDate.toISOString(),
          max_players: parsedMaxPlayers,
          hourly_rate: parsedHourlyRate,
          duration_minutes: parsedDuration,
          friends_open_after_hours: parsedFriendsHours,
          is_public: isPublic,
        }),
      });
      hapticNotification("success");
      await onCreated(res.id);
      onClose();
    } catch (err: any) {
      hapticNotification("error");
      const msg =
        err?.message && err.message !== "[object Object]"
          ? err.message
          : "Не удалось создать игру. Проверьте параметры и попробуйте снова.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          className="absolute top-5 right-5 p-1.5 rounded-full bg-slate-800 text-slate-400 hover:text-white transition"
          aria-label="Закрыть"
        >
          <X className="w-4 h-4" />
        </button>

        <h3 className="text-base font-bold text-white mb-1 flex items-center gap-2 pr-8">
          <PlusCircle className="w-5 h-5 text-emerald-400 shrink-0" />
          Создать игру
        </h3>
        <p className="text-xs text-slate-400 mb-4">
          Настройте параметры сбора. После создания вы сможете поделиться карточкой в любой чат.
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1">
              Название матча
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="⚽ Футбол 5х5"
              maxLength={80}
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1 flex items-center gap-1">
                <Calendar className="w-3 h-3 text-emerald-400" />
                Дата
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Время
              </label>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Лимит игроков
              </label>
              <input
                type="number"
                min={2}
                max={100}
                step={1}
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Длительность (мин)
              </label>
              <input
                type="number"
                min={1}
                max={600}
                step={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Аренда (грн/час)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={hourlyRate}
                onChange={(e) => setHourlyRate(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Друзья через (ч)
              </label>
              <input
                type="number"
                min={0}
                max={168}
                step={1}
                value={friendsOpenAfterHours}
                onChange={(e) => setFriendsOpenAfterHours(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          {/* Public / Private toggle */}
          <button
            type="button"
            onClick={() => setIsPublic((prev) => !prev)}
            className={`w-full p-3 rounded-2xl border text-left transition flex items-center justify-between gap-3 ${
              isPublic
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {isPublic ? (
                <Globe className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              )}
              <div>
                <p className="text-xs font-semibold">
                  {isPublic ? "Открытый сбор (в общей афише)" : "Приватная игра (по ссылке)"}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {isPublic
                    ? "Игра будет видна всем пользователям на вкладке «Афиша»"
                    : "Участие доступно только тем, кому вы отправите ссылку или карточку"}
                </p>
              </div>
            </div>

            <span
              className={`w-10 h-5 rounded-full p-0.5 transition shrink-0 flex items-center ${
                isPublic ? "bg-emerald-500 justify-end" : "bg-slate-700 justify-start"
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="py-2.5 rounded-xl bg-slate-800 text-slate-400 text-xs font-semibold hover:text-white transition"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={loading}
              className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition"
            >
              {loading ? "Создаём..." : "Создать игру"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
