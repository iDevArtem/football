// frontend/src/pages/CreateGamePage.tsx
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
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
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail } from "../types/domain";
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
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialClubIdParam = searchParams.get("club_id")?.trim() || "";
  const initialFormat = inferFormatFromMaxPlayers(DEFAULT_MAX_PLAYERS);

  const [selectedClubId, setSelectedClubId] = useState<string>(initialClubIdParam);
  const [manageableClubs, setManageableClubs] = useState<ClubDetail[]>([]);
  const [clubsLoading, setClubsLoading] = useState(false);

  const [title, setTitle] = useState("Футбол");
  const [date, setDate] = useState(() => getDefaultGameDate());
  const [time, setTime] = useState("19:00");
  const [venue, setVenue] = useState(() =>
    initialClubIdParam ? "" : getLocationLabel(user?.default_location)
  );
  const [city, setCity] = useState(() =>
    initialClubIdParam ? "" : user?.city?.trim() || ""
  );
  const [teamsCount, setTeamsCount] = useState(String(initialFormat.teamsCount));
  const [playersPerTeam, setPlayersPerTeam] = useState(
    String(initialFormat.playersPerTeam)
  );
  const [maxPlayers, setMaxPlayers] = useState(String(DEFAULT_MAX_PLAYERS));
  const [hourlyRate, setHourlyRate] = useState(String(DEFAULT_HOURLY_RATE));
  const [durationMinutes, setDurationMinutes] = useState(
    String(DEFAULT_DURATION_MINUTES)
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
            const clubFormat = inferFormatFromMaxPlayers(clubMax);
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
      navigate("/");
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
      const nextFormat = inferFormatFromMaxPlayers(DEFAULT_MAX_PLAYERS);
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
      const clubFormat = inferFormatFromMaxPlayers(clubMax);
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
        ? 2
        : Number.isInteger(currentTeams) &&
            currentTeams >= 2 &&
            currentTeams <= 10 &&
            currentTeams * preset <= 60
          ? currentTeams
          : 2;
    setPlayersPerTeam(String(preset));
    setTeamsCount(String(nextTeams));
    setMaxPlayers(String(Math.min(60, nextTeams * preset)));
  };

  const handleTeamsChange = (nextVal: string) => {
    formatEditedRef.current = true;
    setTeamsCount(nextVal);
    const t = Number(nextVal);
    const p = Number(playersPerTeam);
    if (
      Number.isInteger(t) &&
      t >= 2 &&
      t <= 10 &&
      Number.isInteger(p) &&
      p >= 2 &&
      p <= 15
    ) {
      setMaxPlayers(String(Math.min(60, t * p)));
    }
  };

  const handlePlayersPerTeamChange = (nextVal: string) => {
    formatEditedRef.current = true;
    setPlayersPerTeam(nextVal);
    const t = Number(teamsCount);
    const p = Number(nextVal);
    if (
      Number.isInteger(t) &&
      t >= 2 &&
      t <= 10 &&
      Number.isInteger(p) &&
      p >= 2 &&
      p <= 15
    ) {
      setMaxPlayers(String(Math.min(60, t * p)));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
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
    });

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
        <div className="cg-m-ball-wrap" aria-hidden="true">
          <img src="/assets/gold/ball.webp" alt="" draggable={false} />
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
                    maxLength={80}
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
                    maxLength={120}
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
                      maxLength={100}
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
                {FORMAT_PRESETS.map((preset) => {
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
                  min={2}
                  max={15}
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
                  min={2}
                  max={10}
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
                  min={2}
                  max={60}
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
                    <option value="0">Приватная игра</option>
                    <option value="1">Открытый сбор</option>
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
                    min={15}
                    max={480}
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
                    min={0}
                    max={100000}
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
                    min={0}
                    max={168}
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
              <button type="submit" className="cg-cta-btn" disabled={loading}>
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
              clubName={activeClubName}
              playersPerTeam={playersPerTeam}
              teamsCount={teamsCount}
              maxPlayers={maxPlayers}
              durationMinutes={durationMinutes}
              hourlyRate={hourlyRate}
            />

            <button type="submit" className="cg-cta-btn" disabled={loading}>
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
