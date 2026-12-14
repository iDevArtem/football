// frontend/src/pages/MyClubsPage.tsx
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Clock,
  Globe,
  Lock,
  MapPin,
  PlusCircle,
  Search,
  Shield,
  Users,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { CreateClubModal } from "../components/CreateClubModal";
import { useAuth } from "../hooks/useAuth";
import type { ClubDetail, ClubSummary } from "../types/domain";
import { CLUB_ROLE_BADGE_CLASSES, CLUB_ROLE_LABELS } from "../utils/clubRoles";

export function MyClubsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const needsEmailVerification = Boolean(
    user && !user.email_verified && !user.telegram_id && !user.providers?.google
  );

  const loadClubs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<ClubSummary[]>("/clubs/my");
      setClubs(data);
    } catch (err: any) {
      setError(err?.message || "Не удалось загрузить ваши клубы");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClubs();
  }, [loadClubs]);

  const handleCreated = async (club: ClubDetail) => {
    setClubs((prev) => [club, ...prev.filter((c) => c.id !== club.id)]);
    navigate(`/cabinet/clubs/${club.id}`);
  };

  return (
    <div className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Shield className="w-5 h-5 text-emerald-400" />
            Мои клубы
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Клубы, в которых вы участвуете или которыми управляете.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/clubs"
            className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition inline-flex items-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" />
            Каталог клубов
          </Link>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 transition inline-flex items-center gap-1.5"
          >
            <PlusCircle className="w-4 h-4" />
            Создать клуб
          </button>
        </div>
      </div>

      {needsEmailVerification && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p>
            Создание новых клубов доступно после подтверждения email или привязки Telegram / Google в{" "}
            <Link to="/cabinet/profile" className="underline font-bold hover:text-white">
              профиле
            </Link>
            .
          </p>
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
          Загружаем список клубов...
        </div>
      ) : clubs.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-4">
          <div className="space-y-1">
            <p className="text-sm font-bold text-slate-200">У вас пока нет клубов</p>
            <p className="text-xs text-slate-400">
              Создайте свой футбольный клуб или подайте заявку в публичный клуб из каталога.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition inline-flex items-center gap-1.5"
            >
              <PlusCircle className="w-4 h-4" />
              Создать клуб
            </button>
            <Link
              to="/clubs"
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
            >
              Найти публичный клуб
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                className="group bg-slate-900 border border-slate-800 hover:border-emerald-500/40 rounded-3xl p-5 transition flex flex-col justify-between gap-4 shadow-lg"
              >
                <div className="flex items-start gap-4">
                  {club.logo_url ? (
                    <img
                      src={club.logo_url}
                      alt={club.name}
                      className="w-12 h-12 rounded-2xl object-cover border border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-600/80 to-teal-500/80 flex items-center justify-center text-white font-extrabold text-sm shrink-0">
                      {initials}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-white group-hover:text-emerald-300 transition truncate">
                        {club.name}
                      </h3>
                      <span className="shrink-0 text-slate-500" title={club.visibility === "private" ? "Закрытый клуб" : "Публичный клуб"}>
                        {club.visibility === "private" ? (
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-sky-400" />
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                      {club.city && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                          {club.city}
                        </span>
                      )}
                      {typeof club.members_count === "number" && (
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-500" />
                          {club.members_count} уч.
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {isPending ? (
                        <span className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                          <Clock className="w-3 h-3" />
                          Заявка на рассмотрении
                        </span>
                      ) : (
                        club.my_roles.map((role) => (
                          <span
                            key={role}
                            className={`text-[10px] px-2.5 py-0.5 rounded-full font-semibold ${CLUB_ROLE_BADGE_CLASSES[role]}`}
                          >
                            {CLUB_ROLE_LABELS[role] || role}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-mono text-[11px]">/{club.slug}</span>
                  <span className="text-emerald-400 font-semibold">
                    {isPending ? "Статус заявки →" : "Открыть кабинет →"}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <CreateClubModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={handleCreated}
      />
    </div>
  );
}
