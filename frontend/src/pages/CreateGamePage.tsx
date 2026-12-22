// frontend/src/pages/CreateGamePage.tsx
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  ChevronDown,
  Clock,
  MapPin,
  Play,
} from "lucide-react";
import { apiRequest } from "../api/client";
import {
  MatchPreviewTicket,
  MobileCostTicket,
} from "../components/create-game/MatchPreviewTicket";
import { NumberStepper } from "../components/create-game/NumberStepper";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail, FieldLimits } from "../types/domain";
import {
  FORMAT_PRESETS,
  getDefaultGameDate,
  getLocationLabel,
  inferFormatFromMaxPlayers,
  validateCreateGameForm,
} from "../utils/createGame";
import "../styles/create-game.css";

const DEFAULT_MAX_PLAYERS = 15;
const DEFAULT_HOURLY_RATE = 600;
const DEFAULT_DURATION_MINUTES = 90;

export function CreateGamePage() {
  const { limits, loaded, retry } = useAppConfig();
  if (!loaded) return <p className="quiet">Загружаем настройки матча…</p>;
  if (!limits) {
    return (
      <div className="panel stack" role="alert">
        Не удалось загрузить настройки матча.
        <button type="button" className="btn secondary" onClick={retry}>Повторить</button>
      </div>
    );
  }
  return <CreateGameForm limits={limits} />;
}

function CreateGameForm({ limits }: { limits: FieldLimits }) {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const rental = useLocation().state?.rental;
  const slot = rental ? new Date(rental.time) : null;
  const initialClubIdParam = searchParams.get("club_id")?.trim() || "";
  const creationDisabled = !user?.is_super_admin && limits.max_active_games_per_user === 0;
  const presets = FORMAT_PRESETS.filter(
    (size) => size >= limits.min_players_per_team && size <= limits.max_players_per_team
  );
  const initialFormat = inferFormatFromMaxPlayers(DEFAULT_MAX_PLAYERS, limits);

  const [selectedClubId, setSelectedClubId] = useState<string>(initialClubIdParam);
  const [manageableClubs, setManageableClubs] = useState<ClubDetail[]>([]);
  const [clubsLoading, setClubsLoading] = useState(false);

  const [title, setTitle] = useState("Футбол");
  const [date, setDate] = useState(() => slot?.toLocaleDateString("sv-SE") ?? getDefaultGameDate());
  const [time, setTime] = useState(() => slot?.toTimeString().slice(0, 5) ?? "19:00");
  const [venue, setVenue] = useState(() =>
    initialClubIdParam ? "" : rental?.place ?? getLocationLabel(user?.default_location)
  );
  const [city, setCity] = useState(() =>
    initialClubIdParam ? "" : rental?.city || user?.city?.trim() || ""
  );
  const [teamsCount, setTeamsCount] = useState(String(initialFormat.teamsCount));
  const [playersPerTeam, setPlayersPerTeam] = useState(
    String(initialFormat.playersPerTeam)
  );
  const [maxPlayers, setMaxPlayers] = useState(String(DEFAULT_MAX_PLAYERS));
  const [hourlyRate, setHourlyRate] = useState(String(rental?.rate ?? DEFAULT_HOURLY_RATE));
  const [durationMinutes, setDurationMinutes] = useState(
    String(rental?.duration ?? DEFAULT_DURATION_MINUTES)
  );
  const [friendsOpenAfterHours, setFriendsOpenAfterHours] = useState("6");
  const [isPublic, setIsPublic] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const venueEditedRef = useRef(false);
  const visibilityEditedRef = useRef(false);
  const formatEditedRef = useRef(false);
  const rateEditedRef = useRef(false);
  const durationEditedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setClubsLoading(true);

    apiRequest<ClubDetail[]>("/clubs/my")
      .then((clubs) => {
        if (cancelled) return;
        const filtered = (clubs || []).filter(
          (c) =>
            c.my_status === "active" &&
            (Boolean(user?.is_super_admin) ||
              c.my_roles?.includes("owner") ||
              c.my_roles?.includes("manager"))
        );
        setManageableClubs(filtered);

        if (initialClubIdParam) {
          const matched = filtered.find((c) => c.id === initialClubIdParam);
          if (matched) {
            const clubMax = matched.default_max_players ?? DEFAULT_MAX_PLAYERS;
            const clubFormat = inferFormatFromMaxPlayers(clubMax, limits);
            if (!formatEditedRef.current) {
              setTeamsCount(String(clubFormat.teamsCount));
              setPlayersPerTeam(String(clubFormat.playersPerTeam));
              setMaxPlayers(String(clubMax));
            }
            if (!rateEditedRef.current) {
              setHourlyRate(
                String(matched.default_hourly_rate ?? DEFAULT_HOURLY_RATE)
              );
            }
            if (!durationEditedRef.current) {
              setDurationMinutes(
                String(
                  matched.default_duration_minutes ?? DEFAULT_DURATION_MINUTES
                )
              );
            }
            if (!venueEditedRef.current) {
              setVenue(getLocationLabel(matched.default_location));
            }
            if (!visibilityEditedRef.current) {
              setIsPublic(matched.visibility === "public");
            }
          } else {
            setSelectedClubId("");
            if (!venueEditedRef.current) {
              setVenue(getLocationLabel(user?.default_location));
            }
            setCity(user?.city?.trim() || "");
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setManageableClubs([]);
          if (initialClubIdParam) {
            setSelectedClubId("");
            if (!venueEditedRef.current) {
              setVenue(getLocationLabel(user?.default_location));
            }
            setCity(user?.city?.trim() || "");
          }
        }
      })
      .finally(() => {
        if (!cancelled) setClubsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialClubIdParam, user?.is_super_admin]);

  const selectedClub =
    manageableClubs.find((c) => c.id === selectedClubId) || null;
  const activeClubName = selectedClub?.name || null;

  const hasInAppHistory =
    typeof window !== "undefined" &&
    typeof window.history.state?.idx === "number" &&
    window.history.state.idx > 0;

  const backLabel =
    initialClubIdParam && hasInAppHistory
      ? "Назад к клубу"
      : hasInAppHistory
        ? "Назад"
        : "К афише";

  const handleBack = () => {
    if (hasInAppHistory) {
      navigate(-1);
    } else {
      navigate("/games");
    }
  };

  const handleClubChange = (nextClubId: string) => {
    setSelectedClubId(nextClubId);
    venueEditedRef.current = false;
    visibilityEditedRef.current = false;
    formatEditedRef.current = false;
    rateEditedRef.current = false;
    durationEditedRef.current = false;

    if (!nextClubId) {
      const nextFormat = inferFormatFromMaxPlayers(DEFAULT_MAX_PLAYERS, limits);
      setTeamsCount(String(nextFormat.teamsCount));
      setPlayersPerTeam(String(nextFormat.playersPerTeam));
      setMaxPlayers(String(DEFAULT_MAX_PLAYERS));
      setHourlyRate(String(DEFAULT_HOURLY_RATE));
      setDurationMinutes(String(DEFAULT_DURATION_MINUTES));
      setVenue(getLocationLabel(user?.default_location));
      setCity(user?.city?.trim() || "");
      setIsPublic(false);
      return;
    }

    const club = manageableClubs.find((c) => c.id === nextClubId);
    if (club) {
      const clubMax = club.default_max_players ?? DEFAULT_MAX_PLAYERS;
      const clubFormat = inferFormatFromMaxPlayers(clubMax, limits);
      setTeamsCount(String(clubFormat.teamsCount));
      setPlayersPerTeam(String(clubFormat.playersPerTeam));
      setMaxPlayers(String(clubMax));
      setHourlyRate(String(club.default_hourly_rate ?? DEFAULT_HOURLY_RATE));
      setDurationMinutes(
        String(club.default_duration_minutes ?? DEFAULT_DURATION_MINUTES)
      );
      setVenue(getLocationLabel(club.default_location));
      setIsPublic(club.visibility === "public");
    }
  };

  const handleSelectPreset = (preset: number) => {
    formatEditedRef.current = true;
    const currentTeams = Number(teamsCount);
    const nextTeams =
      preset >= 6
        ? limits.min_teams
        : Number.isInteger(currentTeams) &&
            currentTeams >= limits.min_teams &&
            currentTeams <= limits.max_teams &&
            currentTeams * preset <= limits.max_players
          ? currentTeams
          : limits.min_teams;
    setPlayersPerTeam(String(preset));
    setTeamsCount(String(nextTeams));
    setMaxPlayers(String(Math.min(limits.max_players, nextTeams * preset)));
  };

  const handleTeamsChange = (nextVal: string) => {
    formatEditedRef.current = true;
    setTeamsCount(nextVal);
    const t = Number(nextVal);
    const p = Number(playersPerTeam);
    if (
      Number.isInteger(t) &&
      t >= limits.min_teams &&
      t <= limits.max_teams &&
      Number.isInteger(p) &&
      p >= limits.min_players_per_team &&
      p <= limits.max_players_per_team
    ) {
      setMaxPlayers(String(Math.min(limits.max_players, t * p)));
    }
  };

  const handlePlayersPerTeamChange = (nextVal: string) => {
    formatEditedRef.current = true;
    setPlayersPerTeam(nextVal);
    const t = Number(teamsCount);
    const p = Number(nextVal);
    if (
      Number.isInteger(t) &&
      t >= limits.min_teams &&
      t <= limits.max_teams &&
      Number.isInteger(p) &&
      p >= limits.min_players_per_team &&
      p <= limits.max_players_per_team
    ) {
      setMaxPlayers(String(Math.min(limits.max_players, t * p)));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (creationDisabled) return;
    setError(null);

    const baseDefaultLocation = selectedClub
      ? selectedClub.default_location
      : !selectedClubId
        ? user?.default_location
        : null;

    const validation = validateCreateGameForm({
      title,
      date,
      time,
      venue,
      city,
      selectedClubId,
      teamsCount,
      playersPerTeam,
      maxPlayers,
      hourlyRate,
      durationMinutes,
      friendsOpenAfterHours,
      isPublic,
      baseDefaultLocation,
    }, limits);

    if (validation.ok === false) {
      setError(validation.error);
      hapticNotification("error");
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ id: string; status: string }>("/games", {
        method: "POST",
        body: JSON.stringify(validation.payload),
      });
      hapticNotification("success");
      toast("Игра создана");
      navigate(`/cabinet/games/${res.id}`, { replace: true });
    } catch (err: unknown) {
      hapticNotification("error");
      const rawMsg =
        err instanceof Error && err.message !== "[object Object]"
          ? err.message
          : "";
      const msg =
        rawMsg === "CONTACT_VERIFICATION_REQUIRED"
          ? "Для публикации игры в общей афише привяжите Telegram или подтвердите email в профиле."
          : rawMsg === "EMAIL_NOT_VERIFIED"
            ? "Подтвердите электронную почту в профиле, чтобы опубликовать открытую игру."
            : rawMsg ||
              "Не удалось создать игру. Проверьте параметры и попробуйте снова.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="cg-page">
      <div className="cg-bg" aria-hidden="true" />

      {/* Mobile Compact Hero Header */}
      <header className="cg-mobile-hero">
        <div className="cg-m-hero-left">
          <button
            type="button"
            className="cg-m-back"
            aria-label="Назад"
            disabled={loading}
            onClick={handleBack}
          >
            <ArrowLeft size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <h1 className="cg-m-title">
            <span className="cg-slashes">//</span>
            <span>СОЗДАТЬ</span>
            <em>ИГРУ</em>
          </h1>
        </div>
      </header>

      <main className="cg-shell">
        <header className="cg-desktop-head">
          <button
            type="button"
            className="cg-back-link"
            disabled={loading}
            onClick={handleBack}
          >
            <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
            <span>{backLabel}</span>
          </button>
          <h1 className="cg-heading">
            <span className="cg-slashes">//</span>
            <span>СОЗДАТЬ</span>
            <em>ИГРУ</em>
          </h1>
        </header>

        <form
          id="create-game-form"
          className="cg-layout"
          noValidate
          onSubmit={handleSubmit}
        >
          <div className="cg-form-col">
            {!user?.is_super_admin && (
              <p className="quiet">
                {creationDisabled ? "Создание игр отключено." :
                  `Лимит активных игр на одного владельца — ${limits.max_active_games_per_user}.`}
              </p>
            )}
            {error ? (
              <p className="cg-alert" role="alert">
                {error}
              </p>
            ) : null}

            <div className="cg-fields">
              {/* Title */}
              <label className="cg-field cg-f-title">
                <span className="cg-label">Название</span>
                <span className="cg-input-wrap">
                  <input
                    type="text"
                    name="title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Футбол"
                    maxLength={limits.max_game_title_length}
                    disabled={loading}
                    required
                  />
                </span>
              </label>

              {/* Date */}
              <label className="cg-field cg-f-date">
                <span className="cg-label">Дата</span>
                <span className="cg-input-wrap has-icon">
                  <Calendar
                    size={16}
                    strokeWidth={2}
                    className="cg-input-icon"
                    aria-hidden="true"
                  />
                  <input
                    type="date"
                    name="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    disabled={loading}
                    required
                  />
                </span>
              </label>

              {/* Time */}
              <label className="cg-field cg-f-time">
                <span className="cg-label">Начало</span>
                <span className="cg-input-wrap has-icon">
                  <Clock
                    size={16}
                    strokeWidth={2}
                    className="cg-input-icon"
                    aria-hidden="true"
                  />
                  <input
                    type="time"
                    name="time"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    disabled={loading}
                    required
                  />
                </span>
              </label>

              {rental && <p>Данные из брони. Проверьте округлённую ставку аренды. После создания свяжите игру в разделе «Мои брони».</p>}
              {/* Venue */}
              <label
                className={`cg-field cg-f-venue${selectedClubId ? " is-full" : ""}`}
              >
                <span className="cg-label">Площадка</span>
                <span className="cg-input-wrap has-icon">
                  <MapPin
                    size={16}
                    strokeWidth={2}
                    className="cg-input-icon"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    name="venue"
                    value={venue}
                    onChange={(e) => {
                      venueEditedRef.current = true;
                      setVenue(e.target.value);
                    }}
                    placeholder="Арена Спорт"
                    maxLength={limits.max_location_title_length}
                    disabled={loading}
                  />
                </span>
              </label>

              {/* City (only for personal games) */}
              {!selectedClubId ? (
                <label className="cg-field cg-f-city">
                  <span className="cg-label">Город</span>
                  <span className="cg-input-wrap has-icon">
                    <MapPin
                      size={16}
                      strokeWidth={2}
                      className="cg-input-icon"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      name="city"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Кропивницкий"
                      maxLength={limits.max_city_length}
                      disabled={loading}
                    />
                  </span>
                </label>
              ) : null}

              {/* Divider 1: Format */}
              <div className="cg-divider cg-f-div-format" aria-hidden="true">
                <span className="cg-divider-slashes">//</span>
                <span className="cg-divider-label">ФОРМАТ МАТЧА</span>
                <span className="cg-divider-line" />
              </div>

              {/* Format Presets */}
              <div
                className="cg-presets cg-f-presets"
                role="group"
                aria-label="Формат матча"
              >
                {presets.map((preset) => {
                  const isSelected = Number(playersPerTeam) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={`cg-preset-btn${isSelected ? " is-active" : ""}`}
                      aria-pressed={isSelected}
                      disabled={loading}
                      onClick={() => handleSelectPreset(preset)}
                    >
                      <span>
                        {preset}×{preset}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Divider 2: Parameters */}
              <div className="cg-divider cg-f-div-params" aria-hidden="true">
                <span className="cg-divider-slashes">//</span>
                <span className="cg-divider-label">ПАРАМЕТРЫ</span>
                <span className="cg-divider-line" />
              </div>

              {/* Organizer */}
              <label className="cg-field cg-f-organizer">
                <span className="cg-label">Организатор</span>
                <span className="cg-input-wrap">
                  <select
                    name="club_id"
                    value={selectedClubId}
                    onChange={(e) => handleClubChange(e.target.value)}
                    disabled={clubsLoading || loading}
                  >
                    <option value="">Личная игра</option>
                    {initialClubIdParam &&
                    !manageableClubs.some((c) => c.id === initialClubIdParam) ? (
                      <option value={initialClubIdParam}>Текущий клуб</option>
                    ) : null}
                    {manageableClubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={15}
                    strokeWidth={2}
                    className="cg-select-chevron"
                    aria-hidden="true"
                  />
                </span>
              </label>

              {/* Players per team */}
              <div className="cg-field cg-f-per-team">
                <label className="cg-label" htmlFor="cg-players-per-team">
                  В команде
                </label>
                <NumberStepper
                  id="cg-players-per-team"
                  name="players_per_team"
                  label="В команде"
                  value={playersPerTeam}
                  min={limits.min_players_per_team}
                  max={limits.max_players_per_team}
                  disabled={loading}
                  onChange={handlePlayersPerTeamChange}
                />
              </div>

              {/* Teams count */}
              <div className="cg-field cg-f-teams">
                <label className="cg-label" htmlFor="cg-teams-count">
                  Команд
                </label>
                <NumberStepper
                  id="cg-teams-count"
                  name="teams_count"
                  label="Команд"
                  value={teamsCount}
                  min={limits.min_teams}
                  max={limits.max_teams}
                  disabled={loading}
                  onChange={handleTeamsChange}
                />
              </div>

              {/* Max players */}
              <div className="cg-field cg-f-max">
                <label className="cg-label" htmlFor="cg-max-players">
                  Лимит игроков
                </label>
                <NumberStepper
                  id="cg-max-players"
                  name="max_players"
                  label="Лимит игроков"
                  value={maxPlayers}
                  min={limits.min_players}
                  max={limits.max_players}
                  disabled={loading}
                  onChange={(nextVal) => {
                    formatEditedRef.current = true;
                    setMaxPlayers(nextVal);
                  }}
                />
              </div>

              {/* Access */}
              <label className="cg-field cg-f-access">
                <span className="cg-label">Доступ</span>
                <span className="cg-input-wrap">
                  <select
                    name="is_public"
                    value={isPublic ? "1" : "0"}
                    disabled={loading}
                    onChange={(e) => {
                      visibilityEditedRef.current = true;
                      setIsPublic(e.target.value === "1");
                    }}
                  >
                    <option value="0">Приватный</option>
                    <option value="1">Открытый</option>
                  </select>
                  <ChevronDown
                    size={15}
                    strokeWidth={2}
                    className="cg-select-chevron"
                    aria-hidden="true"
                  />
                </span>
              </label>

              {/* Duration */}
              <label className="cg-field cg-f-duration">
                <span className="cg-label">Длительность, мин</span>
                <span className="cg-input-wrap">
                  <input
                    type="number"
                    inputMode="numeric"
                    name="duration_minutes"
                    min={limits.min_duration_minutes}
                    max={limits.max_duration_minutes}
                    step={1}
                    value={durationMinutes}
                    onChange={(e) => {
                      durationEditedRef.current = true;
                      setDurationMinutes(e.target.value);
                    }}
                    disabled={loading}
                    required
                  />
                </span>
              </label>

              {/* Hourly rate */}
              <label className="cg-field cg-f-rate">
                <span className="cg-label">Аренда, ₴ / час</span>
                <span className="cg-input-wrap">
                  <input
                    type="number"
                    inputMode="numeric"
                    name="hourly_rate"
                    min={limits.min_hourly_rate}
                    max={limits.max_hourly_rate}
                    step={1}
                    value={hourlyRate}
                    onChange={(e) => {
                      rateEditedRef.current = true;
                      setHourlyRate(e.target.value);
                    }}
                    disabled={loading}
                    required
                  />
                </span>
              </label>

              {/* Friends open after hours */}
              <label className="cg-field cg-f-friends">
                <span className="cg-label">Друзья через, ч</span>
                <span className="cg-input-wrap">
                  <input
                    type="number"
                    inputMode="numeric"
                    name="friends_open_after_hours"
                    min={limits.min_friends_hours}
                    max={limits.max_friends_hours}
                    step={1}
                    value={friendsOpenAfterHours}
                    onChange={(e) => setFriendsOpenAfterHours(e.target.value)}
                    disabled={loading}
                    required
                  />
                </span>
              </label>
            </div>

            {isPublic && user && !user.is_verified ? (
              <p className="cg-verify-note" role="status">
                Для публикации игры в общей афише привяжите Telegram или
                подтвердите email в{" "}
                <Link to="/cabinet/profile?tab=account">профиле</Link>.
              </p>
            ) : null}

            {/* Mobile Cost Ticket + CTA */}
            <div className="cg-mobile-footer">
              <MobileCostTicket
                hourlyRate={hourlyRate}
                durationMinutes={durationMinutes}
                maxPlayers={maxPlayers}
              />
              <button type="submit" className="cg-cta-btn" disabled={loading || creationDisabled}>
                <span className="cg-cta-inner">
                  <Play size={16} fill="currentColor" aria-hidden="true" />
                  <span>{loading ? "СОЗДАЁМ..." : "СОЗДАТЬ ИГРУ"}</span>
                </span>
              </button>
            </div>
          </div>

          {/* Desktop Right Column: Live Match Preview Ticket + CTA */}
          <div className="cg-preview-col">
            <MatchPreviewTicket
              title={title}
              date={date}
              time={time}
              venue={venue}
              city={city}
              clubId={selectedClubId || null}
              clubName={activeClubName}
              playersPerTeam={playersPerTeam}
              teamsCount={teamsCount}
              maxPlayers={maxPlayers}
              durationMinutes={durationMinutes}
              hourlyRate={hourlyRate}
              isPublic={isPublic}
            />

            <button type="submit" className="cg-cta-btn" disabled={loading || creationDisabled}>
              <span className="cg-cta-inner">
                <Play size={18} fill="currentColor" aria-hidden="true" />
                <span>{loading ? "СОЗДАЁМ..." : "СОЗДАТЬ ИГРУ"}</span>
              </span>
            </button>

            <button
              type="button"
              className="cg-cancel-btn"
              disabled={loading}
              onClick={handleBack}
            >
              Отмена
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
