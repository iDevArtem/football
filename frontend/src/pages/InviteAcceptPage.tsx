// frontend/src/pages/InviteAcceptPage.tsx
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Globe, Lock, MapPin, Shield, Users } from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import type { AcceptInviteResponse, ClubInvitePreview, ClubRole } from "../types/domain";

const ROLE_LABELS: Record<ClubRole, string> = {
  owner: "Владелец",
  manager: "Менеджер",
  coach: "Тренер",
  player: "Игрок",
};

export function InviteAcceptPage() {
  const { token } = useParams<{ token: string }>();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [preview, setPreview] = useState<ClubInvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setLoadError("Неверная ссылка приглашения");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    apiRequest<ClubInvitePreview>(`/clubs/invites/${encodeURIComponent(token)}`)
      .then((data) => {
        if (!cancelled) {
          setPreview(data);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setLoadError(err?.message || "Приглашение не найдено или больше недействительно");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAccept = async () => {
    if (!token) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const res = await apiRequest<AcceptInviteResponse>(
        `/clubs/invites/${encodeURIComponent(token)}/accept`,
        { method: "POST" }
      );
      navigate(`/cabinet/clubs/${res.club_id}`, { replace: true });
    } catch (err: any) {
      setAcceptError(err?.message || "Не удалось принять приглашение");
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">Загружаем приглашение в клуб...</p>
      </div>
    );
  }

  if (loadError || !preview) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center shadow-2xl space-y-5">
          <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold text-white">Приглашение недействительно</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {loadError || "Ссылка истекла, была отозвана или исчерпала лимит использований."}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Link
              to="/clubs"
              className="py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs transition"
            >
              Каталог публичных клубов
            </Link>
            <Link
              to="/"
              className="py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition"
            >
              На главную
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const nextParam = encodeURIComponent(`/invite/${token}`);
  const clubInitials = (preview.club_name || "FC").slice(0, 2).toUpperCase();

  return (
    <div className="max-w-md mx-auto px-4 py-10 sm:py-14">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="text-center space-y-3">
          {preview.club_logo_url ? (
            <img
              src={preview.club_logo_url}
              alt={preview.club_name}
              className="w-16 h-16 rounded-2xl object-cover mx-auto border border-slate-700"
            />
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center text-white font-extrabold text-xl mx-auto shadow-lg shadow-emerald-500/20">
              {clubInitials}
            </div>
          )}

          <div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-bold uppercase tracking-wider mb-2">
              <Users className="w-3 h-3" />
              Приглашение в клуб
            </span>
            <h2 className="text-xl font-extrabold text-white">{preview.club_name}</h2>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
            {preview.club_city && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                {preview.club_city}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              {preview.club_visibility === "private" ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  Закрытый клуб
                </>
              ) : (
                <>
                  <Globe className="w-3.5 h-3.5 text-sky-400" />
                  Публичный клуб
                </>
              )}
            </span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2">
          <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-emerald-400" />
            Выдаваемые роли
          </p>
          <div className="flex flex-wrap gap-1.5">
            {(preview.default_roles.length > 0 ? preview.default_roles : (["player"] as ClubRole[])).map(
              (role) => (
                <span
                  key={role}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs font-semibold"
                >
                  {ROLE_LABELS[role] || role}
                </span>
              )
            )}
          </div>
        </div>

        {acceptError && (
          <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{acceptError}</span>
          </div>
        )}

        {user ? (
          <button
            type="button"
            onClick={handleAccept}
            disabled={accepting}
            className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-110 disabled:opacity-50 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 transition"
          >
            <CheckCircle2 className="w-4 h-4" />
            {accepting ? "Вступаем в клуб..." : "Вступить в клуб"}
          </button>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs text-center text-slate-400">
              Войдите или зарегистрируйтесь, чтобы принять приглашение
            </p>
            <Link
              to={`/login?next=${nextParam}`}
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-110 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 flex items-center justify-center transition"
            >
              Войти и вступить
            </Link>
            <Link
              to={`/register?next=${nextParam}`}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs flex items-center justify-center transition"
            >
              Зарегистрироваться
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
