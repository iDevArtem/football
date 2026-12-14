// frontend/src/pages/PublicClubDetailPage.tsx
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Globe,
  Lock,
  MapPin,
  Shield,
  Users,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail } from "../types/domain";

export function PublicClubDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();

  const [club, setClub] = useState<ClubDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) {
      setLoading(false);
      setError("Клуб не указан");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<ClubDetail>(`/clubs/${encodeURIComponent(slug)}`)
      .then((data) => {
        if (!cancelled) {
          setClub(data);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || "Клуб не найден");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, user?.id]);

  const handleJoinRequest = async () => {
    if (!club) return;
    setSubmitting(true);
    setActionError(null);
    try {
      await apiRequest(`/clubs/${club.id}/join-request`, { method: "POST" });
      hapticNotification("success");
      setClub((prev) => (prev ? { ...prev, my_status: "pending" } : prev));
    } catch (err: any) {
      hapticNotification("error");
      setActionError(err?.message || "Не удалось подать заявку");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">Загружаем информацию о клубе...</p>
      </div>
    );
  }

  if (error || !club) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-white">Клуб не найден</h2>
          <p className="text-xs text-slate-400">{error || "Клуб скрыт или больше не существует."}</p>
          <Link
            to="/clubs"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Вернуться в каталог
          </Link>
        </div>
      </div>
    );
  }

  const initials = (club.name || "FC").slice(0, 2).toUpperCase();
  const nextLoginUrl = encodeURIComponent(`/clubs/${club.slug || club.id}`);

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      <Link
        to="/clubs"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition"
      >
        <ArrowLeft className="w-4 h-4" />
        Все публичные клубы
      </Link>

      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5">
          {club.logo_url ? (
            <img
              src={club.logo_url}
              alt={club.name}
              className="w-20 h-20 rounded-3xl object-cover border border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-20 h-20 rounded-3xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center text-white font-extrabold text-2xl shrink-0 shadow-lg shadow-emerald-500/20">
              {initials}
            </div>
          )}

          <div className="space-y-2 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[11px] font-semibold">
                {club.visibility === "private" ? (
                  <>
                    <Lock className="w-3 h-3 text-amber-400" />
                    Закрытый клуб
                  </>
                ) : (
                  <>
                    <Globe className="w-3 h-3 text-sky-400" />
                    Публичный клуб
                  </>
                )}
              </span>
              {typeof club.members_count === "number" && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 text-[11px] font-semibold">
                  <Users className="w-3 h-3" />
                  {club.members_count} участников
                </span>
              )}
            </div>

            <h1 className="text-2xl font-extrabold text-white">{club.name}</h1>

            {club.city && (
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                {club.city}
              </p>
            )}
          </div>
        </div>

        {club.description ? (
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80">
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed whitespace-pre-line">
              {club.description}
            </p>
          </div>
        ) : (
          <p className="text-xs text-slate-500 italic">Описание клуба пока не заполнено.</p>
        )}

        {club.default_location && (club.default_location.title || club.default_location.address) && (
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80 flex items-start gap-2.5 text-xs text-slate-300">
            <MapPin className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-white">
                Домашнее поле: {club.default_location.title || "Стадион"}
              </p>
              {club.default_location.address && (
                <p className="text-slate-400 mt-0.5">{club.default_location.address}</p>
              )}
            </div>
          </div>
        )}

        {actionError && (
          <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          {club.my_status === "active" ? (
            <Link
              to={`/cabinet/clubs/${club.id}`}
              className="w-full sm:w-auto px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 transition flex items-center justify-center gap-2"
            >
              <Shield className="w-4 h-4" />
              Перейти в кабинет клуба
            </Link>
          ) : club.my_status === "pending" ? (
            <div className="w-full sm:w-auto px-5 py-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-xs flex items-center justify-center gap-2">
              <Clock className="w-4 h-4" />
              Заявка на рассмотрении
            </div>
          ) : club.my_status === "banned" ? (
            <div className="w-full sm:w-auto px-5 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 font-semibold text-xs">
              Доступ в этот клуб ограничен
            </div>
          ) : user ? (
            <button
              type="button"
              onClick={handleJoinRequest}
              disabled={submitting}
              className="w-full sm:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-110 disabled:opacity-50 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 transition flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? "Отправляем заявку..." : "Подать заявку"}
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <Link
                to={`/login?next=${nextLoginUrl}`}
                className="flex-1 sm:flex-initial px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs text-center transition"
              >
                Войти, чтобы подать заявку
              </Link>
              <Link
                to={`/register?next=${nextLoginUrl}`}
                className="flex-1 sm:flex-initial px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs text-center transition"
              >
                Регистрация
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
