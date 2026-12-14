// frontend/src/pages/PlayerProfilePage.tsx
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Edit3,
  Footprints,
  Lock,
  MapPin,
  Shield,
  UserCheck,
  UserX,
} from "lucide-react";
import { ApiError, apiRequest } from "../api/client";
import { PositionBadges } from "../components/PositionBadges";
import { useAuth } from "../hooks/useAuth";
import type { PreferredFoot, PublicPlayerProfile } from "../types/domain";
import { CLUB_ROLE_BADGE_CLASSES, CLUB_ROLE_LABELS } from "../utils/clubRoles";

const FOOT_LABELS: Record<PreferredFoot, string> = {
  right: "Правая",
  left: "Левая",
  both: "Обе",
};

function getInitials(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (name || "ИГ").slice(0, 2).toUpperCase();
}

function formatExperienceYears(years: number): string {
  const mod100 = years % 100;
  const mod10 = years % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${years} лет`;
  if (mod10 === 1) return `${years} год`;
  if (mod10 >= 2 && mod10 <= 4) return `${years} года`;
  return `${years} лет`;
}

export function PlayerProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [profile, setProfile] = useState<PublicPlayerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      setErrorStatus(404);
      setErrorMessage("Пользователь не указан");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorStatus(null);
    setErrorMessage(null);

    apiRequest<PublicPlayerProfile>(`/users/${userId}`)
      .then((data) => {
        if (!cancelled) {
          setProfile(data);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProfile(null);
        if (err instanceof ApiError) {
          setErrorStatus(err.status);
          setErrorMessage(err.message);
        } else {
          setErrorStatus(500);
          setErrorMessage("Не удалось загрузить профиль игрока");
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
  }, [userId, reloadNonce]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3">
        <div className="w-7 h-7 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-400">Загрузка профиля игрока...</p>
      </div>
    );
  }

  if (errorStatus === 403) {
    return (
      <div className="max-w-xl mx-auto py-8">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-extrabold text-white">
            Профиль доступен только одноклубникам
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
            Чтобы просматривать игровой профиль и контакты участника, вы должны состоять с ним в одном активном клубе.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Назад
            </button>
            <Link
              to="/cabinet/clubs"
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
            >
              Мои клубы
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (errorStatus === 404 || errorStatus === 400 || !profile) {
    const isNotFound = errorStatus === 404 || errorStatus === 400 || !errorMessage;
    return (
      <div className="max-w-xl mx-auto py-8">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-slate-800 border border-slate-700 text-slate-400 flex items-center justify-center mx-auto">
            {isNotFound ? <UserX className="w-6 h-6" /> : <AlertCircle className="w-6 h-6 text-red-400" />}
          </div>
          <h2 className="text-lg font-extrabold text-white">
            {isNotFound ? "Игрок не найден" : "Ошибка загрузки профиля"}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
            {isNotFound
              ? "Профиль пользователя не найден или недоступен."
              : errorMessage || "Попробуйте обновить страницу позже."}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Назад
            </button>
            {!isNotFound ? (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
              >
                Повторить
              </button>
            ) : (
              <Link
                to="/cabinet"
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
              >
                На главную кабинета
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  const displayName =
    profile.display_name ||
    [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
    "Игрок";
  const isMe = Boolean(user && user.id === profile.id);
  const foot = profile.player_profile?.preferred_foot || null;
  const coach = profile.coach_profile;
  const hasCoachInfo = Boolean(
    coach?.specialization ||
      (coach?.experience_years !== null && coach?.experience_years !== undefined) ||
      coach?.bio
  );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white text-xs font-semibold transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Назад
        </button>

        {isMe && (
          <Link
            to="/cabinet/profile"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-bold transition"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Редактировать профиль
          </Link>
        )}
      </div>

      {/* Main Header Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          {profile.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt={displayName}
              className="w-16 h-16 rounded-2xl object-cover border border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center text-white font-extrabold text-xl shadow-lg shadow-emerald-500/20 shrink-0">
              {getInitials(displayName)}
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-extrabold text-white truncate">{displayName}</h2>
              {isMe && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                  Это вы
                </span>
              )}
            </div>

            {profile.city && (
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{profile.city}</span>
              </p>
            )}
          </div>
        </div>

        {/* Player Attributes */}
        <div className="pt-4 border-t border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">Профиль игрока</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1.5">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                Амплуа
              </p>
              <PositionBadges
                primaryPosition={profile.player_profile?.primary_position}
                secondaryPositions={profile.player_profile?.secondary_positions}
                variant="pills"
                emptyLabel="Амплуа не указано"
              />
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1.5">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                Рабочая нога
              </p>
              <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Footprints className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{foot ? FOOT_LABELS[foot] || foot : "Не указана"}</span>
              </p>
            </div>
          </div>

          {profile.bio && (
            <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                О себе
              </p>
              <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                {profile.bio}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Coach Section */}
      {hasCoachInfo && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-3">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-purple-400" />
            <h3 className="text-sm font-bold text-white">Профиль тренера</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {coach.specialization && (
              <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Специализация
                </p>
                <p className="text-xs font-semibold text-slate-200">{coach.specialization}</p>
              </div>
            )}

            {coach.experience_years !== null && coach.experience_years !== undefined && (
              <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Опыт работы
                </p>
                <p className="text-xs font-semibold text-slate-200">
                  {formatExperienceYears(coach.experience_years)}
                </p>
              </div>
            )}
          </div>

          {coach.bio && (
            <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                Тренерский опыт и подход
              </p>
              <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                {coach.bio}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Shared Clubs */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">
              Общие клубы ({profile.shared_clubs.length})
            </h3>
          </div>
        </div>

        {profile.shared_clubs.length === 0 ? (
          <p className="text-xs text-slate-500">Нет общих активных клубов.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {profile.shared_clubs.map((club) => {
              const initials = (club.name || "FC").slice(0, 2).toUpperCase();
              return (
                <Link
                  key={club.id}
                  to={`/cabinet/clubs/${club.id}`}
                  className="p-4 rounded-2xl bg-slate-950/60 hover:bg-slate-950 border border-slate-800 hover:border-emerald-500/40 transition flex items-start gap-3"
                >
                  {club.logo_url ? (
                    <img
                      src={club.logo_url}
                      alt={club.name}
                      className="w-10 h-10 rounded-xl object-cover border border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600/80 to-teal-500/80 flex items-center justify-center text-white font-extrabold text-xs shrink-0">
                      {initials}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-xs font-bold text-white truncate">{club.name}</p>
                    {club.city && (
                      <p className="text-[11px] text-slate-400 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
                        <span className="truncate">{club.city}</span>
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1">
                      {(club.roles || []).map((role) => (
                        <span
                          key={role}
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            CLUB_ROLE_BADGE_CLASSES[role] || "bg-slate-800 text-slate-300"
                          }`}
                        >
                          {CLUB_ROLE_LABELS[role] || role}
                        </span>
                      ))}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
