// frontend/src/pages/PublicClubsPage.tsx
import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, CheckCircle2, Clock, MapPin, Search, Shield, Users, X } from "lucide-react";
import { apiRequest } from "../api/client";
import type { ClubSummary } from "../types/domain";

export function PublicClubsPage() {
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [city, setCity] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [appliedCity, setAppliedCity] = useState("");

  const fetchClubs = useCallback(async (searchQuery: string, cityFilter: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      if (cityFilter.trim()) params.set("city", cityFilter.trim());
      params.set("limit", "40");
      const qs = params.toString();
      const data = await apiRequest<ClubSummary[]>(`/clubs${qs ? `?${qs}` : ""}`);
      setClubs(data);
    } catch (err: any) {
      setError(err?.message || "Не удалось загрузить каталог клубов");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchClubs(appliedQ, appliedCity);
  }, [appliedQ, appliedCity, fetchClubs]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedQ(q);
    setAppliedCity(city);
  };

  const handleReset = () => {
    setQ("");
    setCity("");
    setAppliedQ("");
    setAppliedCity("");
  };

  const hasFilters = Boolean(appliedQ.trim() || appliedCity.trim());

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      {/* Header & Search */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[11px] font-semibold mb-2">
              <Shield className="w-3.5 h-3.5" />
              Каталог сообществ
            </span>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white">Публичные клубы</h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Найдите футбольный клуб в своём городе и подайте заявку на вступление.
            </p>
          </div>
          <Link
            to="/cabinet/clubs"
            className="shrink-0 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition text-center"
          >
            Мои клубы
          </Link>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Название клуба или описание..."
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
            />
          </div>

          <div className="sm:col-span-4 relative">
            <MapPin className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Город (например, Киев)"
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
            />
          </div>

          <div className="sm:col-span-2 flex gap-2">
            <button
              type="submit"
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs transition shadow-sm"
            >
              Найти
            </button>
            {hasFilters && (
              <button
                type="button"
                onClick={handleReset}
                title="Сбросить фильтры"
                className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </form>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center p-12 text-slate-400 text-xs gap-2">
          <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          Загружаем публичные клубы...
        </div>
      ) : clubs.length === 0 ? (
        <div className="p-10 rounded-3xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-300">Клубы не найдены</p>
          <p className="text-xs text-slate-500">
            {hasFilters
              ? "Попробуйте изменить параметры поиска или сбросить фильтры."
              : "Пока нет публичных клубов. Создайте первый клуб в личном кабинете!"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {clubs.map((club) => {
            const initials = (club.name || "FC").slice(0, 2).toUpperCase();
            return (
              <Link
                key={club.id}
                to={`/clubs/${club.slug || club.id}`}
                className="group bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-500/40 rounded-3xl p-5 transition flex flex-col justify-between gap-4 shadow-lg"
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

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-white group-hover:text-emerald-300 transition truncate">
                        {club.name}
                      </h3>
                      {club.my_status === "active" && (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          Вы в клубе
                        </span>
                      )}
                      {club.my_status === "pending" && (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                          <Clock className="w-3 h-3" />
                          На рассмотрении
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 mt-1">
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

                    {club.description && (
                      <p className="text-xs text-slate-400 mt-2.5 line-clamp-2 leading-relaxed">
                        {club.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-mono text-[11px]">/{club.slug}</span>
                  <span className="text-emerald-400 font-semibold group-hover:translate-x-0.5 transition">
                    Подробнее →
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
