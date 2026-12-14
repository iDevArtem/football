// frontend/src/pages/CabinetDashboardPage.tsx
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Clock,
  MapPin,
  MessageCircle,
  Shield,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import type { ClubSummary, GameSummary } from "../types/domain";
import { CLUB_ROLE_BADGE_CLASSES, CLUB_ROLE_LABELS } from "../utils/clubRoles";
import { parseUtcDate } from "../utils/dates";

function readDismissedFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeDismissedFlag(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // ignore storage errors in restricted webviews
  }
}

function formatGameWhen(isoString: string): string {
  const d = parseUtcDate(isoString);
  if (!d) return "";
  const datePart = d.toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const timePart = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${datePart}, ${timePart}`;
}

export function CabinetDashboardPage() {
  const { user } = useAuth();
  const [games, setGames] = useState<GameSummary[]>([]);
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const posDismissKey = user ? `dismiss_onboard_position_${user.id}` : "";
  const botDismissKey = user ? `dismiss_onboard_bot_${user.id}` : "";

  const [dismissedPosition, setDismissedPosition] = useState(() =>
    posDismissKey ? readDismissedFlag(posDismissKey) : false
  );
  const [dismissedBot, setDismissedBot] = useState(() =>
    botDismissKey ? readDismissedFlag(botDismissKey) : false
  );

  useEffect(() => {
    if (!user) return;
    setDismissedPosition(readDismissedFlag(`dismiss_onboard_position_${user.id}`));
    setDismissedBot(readDismissedFlag(`dismiss_onboard_bot_${user.id}`));
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      apiRequest<GameSummary[]>("/games/my"),
      apiRequest<ClubSummary[]>("/clubs/my"),
    ])
      .then(([gamesData, clubsData]) => {
        if (cancelled) return;
        const sortedGames = [...gamesData].sort((a, b) => {
          const da = parseUtcDate(a.start_at)?.getTime() ?? 0;
          const db = parseUtcDate(b.start_at)?.getTime() ?? 0;
          return da - db;
        });
        setGames(sortedGames);
        setClubs(clubsData);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || "Не удалось загрузить данные кабинета");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const showPositionCallout = Boolean(
    user && !user.player_profile?.primary_position && !dismissedPosition
  );
  const showBotCallout = Boolean(user && !user.bot_started && !dismissedBot);

  return (
    <div className="space-y-6">
      {/* Greeting header */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-white">
            Привет, {user?.display_name || user?.first_name || "Игрок"}!
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Ближайшие матчи ваших клубов и быстрый доступ к составам.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/clubs"
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
          >
            Каталог клубов
          </Link>
          <Link
            to="/cabinet/clubs"
            className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition shadow-sm"
          >
            Мои клубы
          </Link>
        </div>
      </div>

      {/* Onboarding Callout Cards */}
      {(showPositionCallout || showBotCallout) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {showPositionCallout && (
            <div className="relative rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-4 pr-10 space-y-2.5">
              <button
                type="button"
                aria-label="Скрыть подсказку"
                onClick={() => {
                  setDismissedPosition(true);
                  if (posDismissKey) writeDismissedFlag(posDismissKey);
                }}
                className="absolute top-3 right-3 p-1 rounded-lg text-emerald-300/70 hover:text-white hover:bg-emerald-500/20 transition"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="flex items-start gap-2.5">
                <UserCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-white">Укажите игровое амплуа</p>
                  <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                    Выберите основную позицию (Вратарь, Защита, Полузащита или Нападение), чтобы одноклубники видели вашу роль.
                  </p>
                </div>
              </div>
              <div className="pl-7">
                <Link
                  to="/cabinet/profile"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300 hover:text-emerald-200 transition"
                >
                  Заполнить профиль
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          )}

          {showBotCallout && (
            <div className="relative rounded-2xl bg-sky-500/10 border border-sky-500/25 p-4 pr-10 space-y-2.5">
              <button
                type="button"
                aria-label="Скрыть подсказку"
                onClick={() => {
                  setDismissedBot(true);
                  if (botDismissKey) writeDismissedFlag(botDismissKey);
                }}
                className="absolute top-3 right-3 p-1 rounded-lg text-sky-300/70 hover:text-white hover:bg-sky-500/20 transition"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="flex items-start gap-2.5">
                <MessageCircle className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-white">
                    Подключи Telegram, чтобы получать карточки игр клуба в ЛС
                  </p>
                  <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                    Откройте диалог с ботом, чтобы мгновенно записываться на матчи и получать уведомления о резерве и оплатах.
                  </p>
                </div>
              </div>
              <div className="pl-7">
                <Link
                  to="/cabinet/profile"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300 hover:text-sky-200 transition"
                >
                  Подключить в профиле
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center p-12 text-slate-400 text-xs gap-2">
          <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          Загружаем матчи и клубы...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Upcoming Games */}
          <section className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                Ближайшие игры ({games.length})
              </h3>
              <Link
                to="/cabinet/games"
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition"
              >
                Все игры →
              </Link>
            </div>

            {games.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-300">Нет предстоящих матчей</p>
                <p className="text-xs text-slate-500">
                  Вступите в клуб или создайте собственную игру во вкладке «Игры».
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <Link
                    to="/cabinet/games"
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
                  >
                    Перейти к играм
                  </Link>
                  <Link
                    to="/clubs"
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
                  >
                    Найти клуб
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {games.slice(0, 6).map((g) => (
                  <Link
                    key={g.id}
                    to={`/cabinet/games/${g.id}`}
                    className="block bg-slate-900 hover:bg-slate-900/90 border border-slate-800 hover:border-emerald-500/40 rounded-2xl p-4 transition space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold uppercase tracking-wider">
                            {g.status_label}
                          </span>
                          {g.club_name && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 font-semibold">
                              <Shield className="w-2.5 h-2.5" />
                              {g.club_name}
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-bold text-white truncate">{g.title}</h4>
                      </div>

                      <span className="shrink-0 text-xs font-mono font-bold text-slate-300 bg-slate-950 px-2.5 py-1 rounded-xl border border-slate-800">
                        {g.confirmed_count}/{g.max_players}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-500" />
                        {formatGameWhen(g.start_at)}
                      </span>
                      {g.location?.title && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                          {g.location.title}
                        </span>
                      )}
                      {g.reserve_count > 0 && (
                        <span className="text-amber-400 font-medium">
                          Резерв: {g.reserve_count}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* My Clubs Quick List */}
          <section className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" />
                Мои клубы ({clubs.length})
              </h3>
              <Link
                to="/cabinet/clubs"
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition"
              >
                Управлять →
              </Link>
            </div>

            {clubs.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-300">Вы ещё не в клубах</p>
                <p className="text-xs text-slate-500">
                  Найдите публичный клуб в каталоге или создайте свой.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Link
                    to="/cabinet/clubs"
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
                  >
                    Создать клуб
                  </Link>
                  <Link
                    to="/clubs"
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
                  >
                    Каталог
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {clubs.map((club) => {
                  const isPending = club.my_status === "pending";
                  const targetUrl = isPending
                    ? `/clubs/${club.slug || club.id}`
                    : `/cabinet/clubs/${club.id}`;
                  const initials = (club.name || "FC").slice(0, 2).toUpperCase();

                  return (
                    <Link
                      key={club.id}
                      to={targetUrl}
                      className="block bg-slate-900 hover:bg-slate-900/90 border border-slate-800 hover:border-emerald-500/40 rounded-2xl p-4 transition"
                    >
                      <div className="flex items-start gap-3">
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
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-sm font-bold text-white truncate">{club.name}</h4>
                            {typeof club.members_count === "number" && (
                              <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 shrink-0">
                                <Users className="w-3 h-3" />
                                {club.members_count}
                              </span>
                            )}
                          </div>

                          {club.city && (
                            <p className="text-[11px] text-slate-400 flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-emerald-400" />
                              {club.city}
                            </p>
                          )}

                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {isPending ? (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                                Заявка на рассмотрении
                              </span>
                            ) : (
                              club.my_roles.map((role) => (
                                <span
                                  key={role}
                                  className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${CLUB_ROLE_BADGE_CLASSES[role]}`}
                                >
                                  {CLUB_ROLE_LABELS[role] || role}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
