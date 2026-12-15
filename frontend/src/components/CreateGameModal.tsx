// frontend/src/components/CreateGameModal.tsx
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail, ClubLocation } from "../types/domain";
import { ModalSheet } from "./ui/ModalSheet";
import { useToast } from "./ui/ToastContext";

export interface CreateGameModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (gameId: string) => void | Promise<void>;
  clubId?: string | null;
  clubName?: string | null;
  defaultMaxPlayers?: number;
  defaultHourlyRate?: number;
  defaultDurationMinutes?: number;
}

function getDefaultDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getLocationLabel(loc?: ClubLocation | null): string {
  if (!loc) return "";
  return loc.title?.trim() || loc.address?.trim() || "";
}

const FORMAT_PRESETS = [5, 6, 7, 8, 11] as const;

function inferFormatFromMaxPlayers(maxPlayers: number): {
  teamsCount: number;
  playersPerTeam: number;
} {
  if (maxPlayers === 15) {
    return { teamsCount: 3, playersPerTeam: 5 };
  }
  if (maxPlayers % 2 === 0 && maxPlayers / 2 >= 2 && maxPlayers / 2 <= 15) {
    return { teamsCount: 2, playersPerTeam: maxPlayers / 2 };
  }
  if (maxPlayers % 3 === 0 && maxPlayers / 3 >= 2 && maxPlayers / 3 <= 15) {
    return { teamsCount: 3, playersPerTeam: maxPlayers / 3 };
  }
  return {
    teamsCount: 2,
    playersPerTeam: Math.max(2, Math.min(15, Math.floor(maxPlayers / 2))),
  };
}

export function CreateGameModal({
  isOpen,
  onClose,
  onCreated,
  clubId = null,
  clubName = null,
  defaultMaxPlayers = 15,
  defaultHourlyRate = 600,
  defaultDurationMinutes = 90,
}: CreateGameModalProps) {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const [selectedClubId, setSelectedClubId] = useState<string>(clubId || "");
  const [manageableClubs, setManageableClubs] = useState<ClubDetail[]>([]);
  const [clubsLoading, setClubsLoading] = useState(false);

  const initialFormat = inferFormatFromMaxPlayers(defaultMaxPlayers);

  const [title, setTitle] = useState("Футбол");
  const [date, setDate] = useState(getDefaultDate);
  const [time, setTime] = useState("19:00");
  const [venue, setVenue] = useState("");
  const [city, setCity] = useState("");
  const [teamsCount, setTeamsCount] = useState(String(initialFormat.teamsCount));
  const [playersPerTeam, setPlayersPerTeam] = useState(
    String(initialFormat.playersPerTeam)
  );
  const [maxPlayers, setMaxPlayers] = useState(String(defaultMaxPlayers));
  const [hourlyRate, setHourlyRate] = useState(String(defaultHourlyRate));
  const [durationMinutes, setDurationMinutes] = useState(
    String(defaultDurationMinutes)
  );
  const [friendsOpenAfterHours, setFriendsOpenAfterHours] = useState("6");
  const [isPublic, setIsPublic] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const venueEditedRef = useRef(false);
  const visibilityEditedRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;

    venueEditedRef.current = false;
    visibilityEditedRef.current = false;

    const initialClubId = clubId || "";
    const resetFormat = inferFormatFromMaxPlayers(defaultMaxPlayers);
    setSelectedClubId(initialClubId);
    setTitle("Футбол");
    setDate(getDefaultDate());
    setTime("19:00");
    setVenue(initialClubId ? "" : getLocationLabel(user?.default_location));
    setCity(initialClubId ? "" : user?.city?.trim() || "");
    setTeamsCount(String(resetFormat.teamsCount));
    setPlayersPerTeam(String(resetFormat.playersPerTeam));
    setMaxPlayers(String(defaultMaxPlayers));
    setHourlyRate(String(defaultHourlyRate));
    setDurationMinutes(String(defaultDurationMinutes));
    setFriendsOpenAfterHours("6");
    setIsPublic(false);
    setError(null);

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

        if (initialClubId) {
          const matched = filtered.find((c) => c.id === initialClubId);
          if (matched) {
            if (!venueEditedRef.current) {
              setVenue(getLocationLabel(matched.default_location));
            }
            if (!visibilityEditedRef.current) {
              setIsPublic(matched.visibility === "public");
            }
          }
        }
      })
      .catch(() => {
        if (!cancelled) setManageableClubs([]);
      })
      .finally(() => {
        if (!cancelled) setClubsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    clubId,
    defaultMaxPlayers,
    defaultHourlyRate,
    defaultDurationMinutes,
    user?.is_super_admin,
    user?.city,
    user?.default_location,
  ]);

  const selectedClub =
    manageableClubs.find((c) => c.id === selectedClubId) || null;
  const activeClubName =
    selectedClub?.name ||
    (selectedClubId && selectedClubId === clubId ? clubName : null);

  const handleClubChange = (nextClubId: string) => {
    setSelectedClubId(nextClubId);
    venueEditedRef.current = false;
    visibilityEditedRef.current = false;

    if (!nextClubId) {
      const nextFormat = inferFormatFromMaxPlayers(defaultMaxPlayers);
      setTeamsCount(String(nextFormat.teamsCount));
      setPlayersPerTeam(String(nextFormat.playersPerTeam));
      setMaxPlayers(String(defaultMaxPlayers));
      setHourlyRate(String(defaultHourlyRate));
      setDurationMinutes(String(defaultDurationMinutes));
      setVenue(getLocationLabel(user?.default_location));
      setCity(user?.city?.trim() || "");
      setIsPublic(false);
      return;
    }

    const club = manageableClubs.find((c) => c.id === nextClubId);
    if (club) {
      const clubMax = club.default_max_players ?? 15;
      const clubFormat = inferFormatFromMaxPlayers(clubMax);
      setTeamsCount(String(clubFormat.teamsCount));
      setPlayersPerTeam(String(clubFormat.playersPerTeam));
      setMaxPlayers(String(clubMax));
      setHourlyRate(String(club.default_hourly_rate ?? 600));
      setDurationMinutes(String(club.default_duration_minutes ?? 90));
      setVenue(getLocationLabel(club.default_location));
      setIsPublic(club.visibility === "public");
    }
  };

  const handleSelectPreset = (preset: number) => {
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

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Введите название игры");
      return;
    }

    if (!date || !time) {
      setError("Укажите дату и время начала матча");
      return;
    }

    const startDate = new Date(`${date}T${time}:00`);
    if (Number.isNaN(startDate.getTime())) {
      setError("Некорректная дата или время");
      return;
    }

    if (startDate.getTime() <= Date.now()) {
      setError("Нельзя создать игру в прошлом");
      return;
    }

    const parsedTeamsCount = Number(teamsCount);
    const parsedPlayersPerTeam = Number(playersPerTeam);
    const parsedMaxPlayers = Number(maxPlayers);
    const parsedHourlyRate = Number(hourlyRate);
    const parsedDuration = Number(durationMinutes);
    const parsedFriendsHours = Number(friendsOpenAfterHours);

    if (
      !Number.isInteger(parsedTeamsCount) ||
      parsedTeamsCount < 2 ||
      parsedTeamsCount > 10
    ) {
      setError("Количество команд должно быть целым числом от 2 до 10");
      return;
    }
    if (
      !Number.isInteger(parsedPlayersPerTeam) ||
      parsedPlayersPerTeam < 2 ||
      parsedPlayersPerTeam > 15
    ) {
      setError("Игроков в команде должно быть целым числом от 2 до 15");
      return;
    }
    if (
      !Number.isInteger(parsedMaxPlayers) ||
      parsedMaxPlayers < 2 ||
      parsedMaxPlayers > 60
    ) {
      setError("Лимит игроков должен быть целым числом от 2 до 60");
      return;
    }
    if (!Number.isInteger(parsedHourlyRate) || parsedHourlyRate < 0) {
      setError("Ставка за час должна быть неотрицательным целым числом");
      return;
    }
    if (
      !Number.isInteger(parsedDuration) ||
      parsedDuration < 15 ||
      parsedDuration > 480
    ) {
      setError("Длительность должна быть от 15 до 480 минут");
      return;
    }
    if (
      !Number.isInteger(parsedFriendsHours) ||
      parsedFriendsHours < 0 ||
      parsedFriendsHours > 168
    ) {
      setError("Задержка открытия друзей должна быть от 0 до 168 часов");
      return;
    }

    setLoading(true);
    try {
      const payload: Record<string, unknown> = {
        title: trimmedTitle,
        start_at: startDate.toISOString(),
        teams_count: parsedTeamsCount,
        players_per_team: parsedPlayersPerTeam,
        max_players: parsedMaxPlayers,
        hourly_rate: parsedHourlyRate,
        duration_minutes: parsedDuration,
        friends_open_after_hours: parsedFriendsHours,
        is_public: isPublic,
      };

      if (selectedClubId) {
        payload.club_id = selectedClubId;
      } else if (city.trim()) {
        payload.city = city.trim();
      }

      const trimmedVenue = venue.trim();
      const baseDefaultLocation = selectedClub
        ? selectedClub.default_location
        : !selectedClubId
          ? user?.default_location
          : null;
      const baseDefaultLabel = getLocationLabel(baseDefaultLocation);

      if (trimmedVenue) {
        if (
          baseDefaultLocation &&
          trimmedVenue === baseDefaultLabel
        ) {
          payload.location = baseDefaultLocation;
        } else {
          payload.location = { title: trimmedVenue, address: "" };
        }
      }

      const res = await apiRequest<{ id: string; status: string }>("/games", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      hapticNotification("success");
      toast("Игра создана");
      await onCreated(res.id);
      onClose();
    } catch (err: any) {
      hapticNotification("error");
      const rawMsg =
        err?.message && err.message !== "[object Object]" ? String(err.message) : "";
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
    <ModalSheet
      open={isOpen}
      onClose={() => {
        if (!loading) onClose();
      }}
      title={selectedClubId ? "Создать игру клуба" : "Создать игру"}
    >
      <p className="muted">
        {activeClubName
          ? `Настройте параметры сбора для клуба «${activeClubName}». Участники клуба получат уведомление.`
          : "Настройте параметры сбора. После создания вы сможете поделиться карточкой в любой чат."}
      </p>

      {error ? (
        <p className="red" role="alert">
          {error}
        </p>
      ) : null}

      <form onSubmit={handleSubmit}>
        <label className="field">
          Организатор
          <select
            name="club_id"
            value={selectedClubId}
            onChange={(e) => handleClubChange(e.target.value)}
            disabled={clubsLoading || loading}
          >
            <option value="">Личная игра</option>
            {clubId && !manageableClubs.some((c) => c.id === clubId) ? (
              <option value={clubId}>{clubName || "Текущий клуб"}</option>
            ) : null}
            {manageableClubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          Название
          <input
            type="text"
            name="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Футбол"
            maxLength={80}
            required
          />
        </label>

        <div className="grid2">
          <label className="field">
            Дата
            <input
              type="date"
              name="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </label>

          <label className="field">
            Начало
            <input
              type="time"
              name="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              required
            />
          </label>
        </div>

        {!selectedClubId ? (
          <div className="grid2">
            <label className="field">
              Площадка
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
              />
            </label>

            <label className="field">
              Город
              <input
                type="text"
                name="city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Киев"
                maxLength={100}
              />
            </label>
          </div>
        ) : (
          <label className="field">
            Площадка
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
            />
          </label>
        )}

        <div className="field">
          <span>Формат матча</span>
          <div className="tabs" role="group" aria-label="Быстрый выбор формата">
            {FORMAT_PRESETS.map((preset) => {
              const isSelected = Number(playersPerTeam) === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={isSelected ? "btn secondary active" : "btn secondary"}
                  style={{ padding: "7px 12px", minHeight: 36 }}
                  onClick={() => handleSelectPreset(preset)}
                >
                  {preset}×{preset}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid3">
          <label className="field">
            В команде
            <input
              type="number"
              name="players_per_team"
              min={2}
              max={15}
              step={1}
              value={playersPerTeam}
              onChange={(e) => handlePlayersPerTeamChange(e.target.value)}
              required
            />
          </label>

          <label className="field">
            Команд
            <input
              type="number"
              name="teams_count"
              min={2}
              max={10}
              step={1}
              value={teamsCount}
              onChange={(e) => handleTeamsChange(e.target.value)}
              required
            />
          </label>

          <label className="field">
            Лимит игроков
            <input
              type="number"
              name="max_players"
              min={2}
              max={60}
              step={1}
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(e.target.value)}
              required
            />
          </label>
        </div>

        <div className="grid2">
          <label className="field">
            Длительность, мин
            <input
              type="number"
              name="duration_minutes"
              min={15}
              max={480}
              step={1}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              required
            />
          </label>

          <label className="field">
            Аренда, ₴ / час
            <input
              type="number"
              name="hourly_rate"
              min={0}
              step={1}
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
              required
            />
          </label>
        </div>

        <div className="grid2">
          <label className="field">
            Друзья через, ч
            <input
              type="number"
              name="friends_open_after_hours"
              min={0}
              max={168}
              step={1}
              value={friendsOpenAfterHours}
              onChange={(e) => setFriendsOpenAfterHours(e.target.value)}
              required
            />
          </label>

          <label className="field">
            Доступ
            <select
              name="is_public"
              value={isPublic ? "1" : "0"}
              onChange={(e) => {
                visibilityEditedRef.current = true;
                setIsPublic(e.target.value === "1");
              }}
            >
              <option value="0">Приватная игра</option>
              <option value="1">Открытый сбор</option>
            </select>
          </label>
        </div>

        {isPublic && user && !user.is_verified ? (
          <small className="muted" role="status">
            Для публикации игры в общей афише привяжите Telegram или подтвердите
            email в{" "}
            <Link
              to="/cabinet/profile?tab=account"
              onClick={onClose}
              style={{ color: "var(--lime)", textDecoration: "underline" }}
            >
              профиле
            </Link>
            .
          </small>
        ) : null}

        <button type="submit" className="btn primary" disabled={loading}>
          <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
          <span>{loading ? "Создаём..." : "Создать игру"}</span>
        </button>

        <button
          type="button"
          className="btn ghost"
          disabled={loading}
          onClick={onClose}
        >
          Отмена
        </button>
      </form>
    </ModalSheet>
  );
}
