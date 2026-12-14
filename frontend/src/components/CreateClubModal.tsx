// frontend/src/components/CreateClubModal.tsx
import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Globe, Lock, Mail, ShieldPlus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail, ClubVisibility } from "../types/domain";

interface CreateClubModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (club: ClubDetail) => void | Promise<void>;
}

export function CreateClubModal({ isOpen, onClose, onCreated }: CreateClubModalProps) {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();

  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<ClubVisibility>("public");
  const [maxPlayers, setMaxPlayers] = useState("15");
  const [durationMinutes, setDurationMinutes] = useState("90");
  const [hourlyRate, setHourlyRate] = useState("600");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendOk, setResendOk] = useState(false);

  const needsEmailVerification = Boolean(
    user && !user.email_verified && !user.telegram_id && !user.providers?.google
  );

  useEffect(() => {
    if (isOpen) {
      setName("");
      setCity(user?.city || "");
      setSlug("");
      setDescription("");
      setVisibility("public");
      setMaxPlayers("15");
      setDurationMinutes("90");
      setHourlyRate("600");
      setError(null);
      setResendOk(false);
    }
  }, [isOpen, user?.city]);

  if (!isOpen) return null;

  const handleResend = async () => {
    setResending(true);
    setError(null);
    setResendOk(false);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      setResendOk(true);
    } catch (err: any) {
      setError(err?.message || "Не удалось отправить письмо");
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsEmailVerification) return;

    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Введите название клуба");
      return;
    }

    const parsedMaxPlayers = Number(maxPlayers);
    const parsedDuration = Number(durationMinutes);
    const parsedRate = Number(hourlyRate);

    if (!Number.isInteger(parsedMaxPlayers) || parsedMaxPlayers < 2 || parsedMaxPlayers > 60) {
      setError("Лимит игроков по умолчанию должен быть от 2 до 60");
      return;
    }
    if (!Number.isInteger(parsedDuration) || parsedDuration < 15 || parsedDuration > 480) {
      setError("Длительность матча по умолчанию должна быть от 15 до 480 минут");
      return;
    }
    if (!Number.isInteger(parsedRate) || parsedRate < 0 || parsedRate > 100000) {
      setError("Ставка аренды должна быть от 0 до 100000");
      return;
    }

    setLoading(true);
    try {
      const created = await apiRequest<ClubDetail>("/clubs", {
        method: "POST",
        body: JSON.stringify({
          name: trimmedName,
          slug: slug.trim() || null,
          city: city.trim() || null,
          description: description.trim() || null,
          visibility,
          default_max_players: parsedMaxPlayers,
          default_duration_minutes: parsedDuration,
          default_hourly_rate: parsedRate,
        }),
      });
      hapticNotification("success");
      await onCreated(created);
      onClose();
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось создать клуб");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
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
          <ShieldPlus className="w-5 h-5 text-emerald-400 shrink-0" />
          Создать клуб
        </h3>
        <p className="text-xs text-slate-400 mb-4">
          Клуб объединяет игроков, расписание игр, роли и Telegram-чаты сообщества.
        </p>

        {needsEmailVerification && (
          <div className="mb-4 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-bold text-amber-200">
                  Требуется подтверждение email
                </p>
                <p className="text-xs text-amber-300/85 leading-relaxed">
                  Чтобы создавать клубы, подтвердите почту ({user?.email || "указанную при регистрации"}) или привяжите Telegram / Google в{" "}
                  <Link
                    to="/cabinet/profile"
                    onClick={onClose}
                    className="underline font-semibold text-amber-200 hover:text-white"
                  >
                    профиле
                  </Link>
                  .
                </p>
              </div>
            </div>
            {user?.email && (
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending}
                  className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-[11px] flex items-center gap-1.5 transition"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {resending ? "Отправляем..." : "Отправить письмо повторно"}
                </button>
                {resendOk && (
                  <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Письмо отправлено
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1">
              Название клуба *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: ФК Спарта"
              maxLength={100}
              required
              disabled={needsEmailVerification || loading}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50 transition"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Город
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Киев"
                maxLength={100}
                disabled={needsEmailVerification || loading}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50 transition"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                Короткая ссылка (slug)
              </label>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="Авто, если пусто"
                maxLength={100}
                disabled={needsEmailVerification || loading}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50 transition"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1">
              Описание
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Формат тренировок, уровень игроков, район..."
              rows={3}
              maxLength={1000}
              disabled={needsEmailVerification || loading}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50 transition resize-none"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1.5">
              Видимость клуба
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={needsEmailVerification || loading}
                onClick={() => setVisibility("public")}
                className={`p-3 rounded-xl border text-left transition ${
                  visibility === "public"
                    ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-200"
                    : "bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Globe className="w-3.5 h-3.5 text-emerald-400" />
                  Публичный
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  Виден в каталоге, игроки могут подавать заявки
                </p>
              </button>

              <button
                type="button"
                disabled={needsEmailVerification || loading}
                onClick={() => setVisibility("private")}
                className={`p-3 rounded-xl border text-left transition ${
                  visibility === "private"
                    ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
                    : "bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  Закрытый
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  Скрыт из каталога, вступление только по инвайтам
                </p>
              </button>
            </div>
          </div>

          <div className="pt-1">
            <p className="text-[11px] font-semibold text-slate-400 mb-2">
              Настройки игр по умолчанию
            </p>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Игроков</label>
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={maxPlayers}
                  onChange={(e) => setMaxPlayers(e.target.value)}
                  disabled={needsEmailVerification || loading}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                />
              </div>
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Мин</label>
                <input
                  type="number"
                  min={15}
                  max={480}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  disabled={needsEmailVerification || loading}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                />
              </div>
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Грн/час</label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={hourlyRate}
                  onChange={(e) => setHourlyRate(e.target.value)}
                  disabled={needsEmailVerification || loading}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                />
              </div>
            </div>
          </div>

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
              disabled={loading || needsEmailVerification}
              className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition"
            >
              {loading ? "Создаём..." : "Создать клуб"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
