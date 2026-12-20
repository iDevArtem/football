// frontend/src/pages/PublicClubsPage.tsx
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MapPin, Search, Shield, Users } from "lucide-react";
import { apiRequest } from "../api/client";
import { Badge } from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { ClubSummary } from "../types/domain";

export function PublicClubsPage() {
  const { limits, loaded } = useAppConfig();
  const { user } = useAuth();
  const { selectedCity, availableCities, registerCities } = useCityFilter();

  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [cityFilter, setCityFilter] = useState(selectedCity);

  useEffect(() => {
    setCityFilter(selectedCity);
  }, [selectedCity]);

  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<ClubSummary[]>(limits ? `/clubs?limit=${limits.max_clubs_per_page}` : "/clubs")
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setClubs(list);
        registerCities(list.map((c) => c.city));
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || "Не удалось загрузить каталог клубов");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, registerCities, limits, loaded]);

  const cityOptions = useMemo(() => {
    const unique = new Set<string>([ALL_CITIES, ...availableCities]);
    for (const club of clubs) {
      const city = club.city?.trim();
      if (city) unique.add(city);
    }
    if (cityFilter && cityFilter !== ALL_CITIES) {
      unique.add(cityFilter);
    }
    return Array.from(unique);
  }, [availableCities, clubs, cityFilter]);

  const filteredClubs = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const normalizedCity = cityFilter.trim().toLowerCase();
    const filterByCity =
      Boolean(normalizedCity) && cityFilter.trim() !== ALL_CITIES;

    return clubs.filter((club) => {
      if (filterByCity) {
        const clubCity = (club.city || "").trim().toLowerCase();
        if (clubCity !== normalizedCity) return false;
      }
      if (needle) {
        const haystack = `${club.name} ${club.description || ""}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [clubs, searchQuery, cityFilter]);

  const handleReset = () => {
    setSearchQuery("");
    setCityFilter(ALL_CITIES);
  };

  const hasFilters = Boolean(
    searchQuery.trim() || cityFilter.trim() !== ALL_CITIES
  );

  return (
    <>
      <div className="row between wrap">
        <SectionHeading as="h1">Каталог клубов</SectionHeading>
        {user ? (
          <Link to="/cabinet/clubs" className="btn secondary">
            <Shield
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>Мои клубы</span>
          </Link>
        ) : null}
      </div>

      <search role="search" className="catSearch">
        <label className="row">
          <Search
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Найти клуб"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Название или описание клуба"
          />
        </label>

        <select
          aria-label="Город"
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
        >
          {cityOptions.map((city) => (
            <option key={city} value={city}>
              {city}
            </option>
          ))}
        </select>
      </search>

      {error ? (
        <div className="panel stack" role="alert">
          <p className="red">{error}</p>
        </div>
      ) : loading ? (
        <div className="panel quiet">Загружаем публичные клубы...</div>
      ) : filteredClubs.length === 0 ? (
        <EmptyState
          icon={Shield}
          title="Клубы не найдены"
          description={
            hasFilters
              ? "Попробуйте другой запрос."
              : "Пока нет публичных клубов. Создайте первый клуб в личном кабинете!"
          }
          action={
            hasFilters ? (
              <button
                type="button"
                className="btn primary"
                onClick={handleReset}
              >
                Все клубы
              </button>
            ) : (
              <Link
                to={user ? "/cabinet/clubs" : "/login?next=/cabinet/clubs"}
                className="btn primary"
              >
                Перейти в клубы
              </Link>
            )
          }
        />
      ) : (
        <div className="grid3">
          {filteredClubs.map((club) => (
            <Link
              key={club.id}
              to={`/clubs/${club.slug || club.id}`}
              className="panel catCard cl-team"
            >
              <div className="row between">
                <span className="row tiny">
                  <MapPin
                    size={16}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>{club.city || "Без города"}</span>
                </span>
                <span className="row tiny">
                  <Users
                    size={16}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>{club.members_count ?? 0}</span>
                </span>
              </div>

              <ClubCrest
                clubId={club.id}
                name={club.name}
                logoUrl={club.logo_url}
                size={86}
              />

              <h2>{club.name}</h2>

              {club.my_status === "active" ? (
                <Badge color="green">Вы в клубе</Badge>
              ) : club.my_status === "pending" ? (
                <Badge color="gold">Заявка отправлена</Badge>
              ) : (
                <Badge color="blue">Набор открыт</Badge>
              )}
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
