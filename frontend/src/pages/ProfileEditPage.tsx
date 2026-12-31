import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Camera, Trash2, Check } from "lucide-react";
import { apiRequest, uploadMedia } from "../api/client";
import { PlayerCard } from "../components/football/PlayerCard";
import { FootballSettings } from "../components/football/Settings";
import { Settings as DirectorySettings } from "../components/community/People";
import { useActions } from "../components/community/shared";
import { ModalSheet } from "../components/ui/ModalSheet";
import { LoadingState, ErrorState } from "../components/ui/Feedback";
import { useGameData } from "../hooks/useGameData";
import type { Football } from "../types/football";
import type { Me } from "../types/community";
import "../components/community/directory.css";

import { POSITION_LABELS } from "../components/ui/Badges";
import { ALLOWED_MIME_TYPES, resizeAndCompressImage } from "../components/ui/ImageUploadField";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useCityFilter } from "../hooks/useCityFilter";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubSummary, PositionCode, PreferredFoot, User } from "../types/domain";
import { formatAuthError } from "../utils/authErrors";
import "../styles/profile-edit.css";

const ALL_POSITIONS: PositionCode[] = ["GK", "DEF", "MID", "FWD"];

const FOOT_OPTIONS: ReadonlyArray<{ value: PreferredFoot | ""; label: string }> = [
  { value: "", label: "Не указана" },
  { value: "right", label: "Правая" },
  { value: "left", label: "Левая" },
  { value: "both", label: "Обе" },
];

function resolveFallbackName(profile: User | null): string {
  if (!profile) return "Игрок";
  return profile.display_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || "Игрок";
}

export function ProfileEditPage() {
  const { limits } = useAppConfig();
  const { user, refreshUser } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const { registerCities } = useCityFilter();
  const navigate = useNavigate();
  const location = useLocation();
  const [panel, setPanel] = useState<"sport" | "directory">();
  const close = () => setPanel(undefined);
  const sport = useGameData<Football>("/football/me", 60000);
  const directory = useGameData<Me>(panel === "directory" ? "/community/me" : null, 60000);
  const { run, busy } = useActions(directory.refresh);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const positionSectionRef = useRef<HTMLDivElement>(null);
  // A late profile response must not replace edits already made in the form.
  const edited = useRef(false);
  const markEdited = () => {
    edited.current = true;
  };

  const [shirt, setShirt] = useState(String(user?.player_profile?.shirt_number ?? ""));
  const [flank, setFlank] = useState(user?.player_profile?.flank);
  const [clubId, setClubId] = useState(user?.player_profile?.card_club);
  const [preview, setPreview] = useState(false);
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [displayName, setDisplayName] = useState(() => resolveFallbackName(user));
  const [city, setCity] = useState(() => user?.city || "");
  const [bio, setBio] = useState(() => user?.bio || "");
  const [avatarUrl, setAvatarUrl] = useState(() => user?.avatar_url || "");
  const [primaryPosition, setPrimaryPosition] = useState<PositionCode | "">(
    () => user?.player_profile?.primary_position || "",
  );
  const [secondaryPositions, setSecondaryPositions] = useState<PositionCode[]>(() => {
    const curPrimary = user?.player_profile?.primary_position || "";
    return (user?.player_profile?.secondary_positions || []).filter((p) => p !== curPrimary);
  });
  const [preferredFoot, setPreferredFoot] = useState<PreferredFoot | "">(
    () => user?.player_profile?.preferred_foot || "",
  );

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([apiRequest<User>("/users/me/profile"), apiRequest<ClubSummary[]>("/clubs/my")]).then(
      ([profileRes, clubsRes]) => {
        if (cancelled) return;
        if (profileRes.status === "fulfilled" && !edited.current) {
          const data = profileRes.value;
          const curPrimary = data.player_profile?.primary_position || "";
          setDisplayName(data.display_name || resolveFallbackName(data));
          setCity(data.city || "");
          setBio(data.bio || "");
          setAvatarUrl(data.avatar_url || "");
          setPrimaryPosition(curPrimary);
          setShirt(String(data.player_profile?.shirt_number ?? ""));
          setFlank(data.player_profile?.flank);
          setClubId(data.player_profile?.card_club);
          setSecondaryPositions(
            (data.player_profile?.secondary_positions || []).filter((p) => p !== curPrimary),
          );
          setPreferredFoot(data.player_profile?.preferred_foot || "");
          registerCities([data.city]);
        }
        if (clubsRes.status === "fulfilled") {
          setClubs(clubsRes.value);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [registerCities]);

  useEffect(() => {
    if (location.hash === "#position" && positionSectionRef.current) {
      const timer = window.setTimeout(() => {
        positionSectionRef.current?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
          block: "center",
        });
      }, 120);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [location.hash]);

  if (!user) return null;

  const fallbackName = resolveFallbackName(user);
  const previewName = displayName.trim() || fallbackName;
  const activeClubs = clubs.filter((c) => (c.my_status ?? c.status) === "active");
  const primaryClub = clubId === undefined ? activeClubs[0] : activeClubs.find((c) => c.id === clubId);
  const handleSelectPrimary = (pos: PositionCode) => {
    markEdited();
    const next = primaryPosition === pos ? "" : pos;
    setFlank(null);
    setPrimaryPosition(next);
    if (next) {
      setSecondaryPositions((prev) => prev.filter((item) => item !== next));
    }
  };

  const handleToggleSecondary = (pos: PositionCode) => {
    if (pos === primaryPosition) return;
    markEdited();
    setSecondaryPositions((prev) => {
      if (prev.includes(pos)) {
        return prev.filter((item) => item !== pos);
      }
      if (!limits || prev.length >= limits.max_secondary_positions) {
        return prev;
      }
      return [...prev, pos];
    });
  };

  const handlePhotoSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setError(null);
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      const msg = "Выберите изображение PNG, JPEG или WebP";
      setError(msg);
      toast(msg, "error");
      return;
    }

    setUploadingPhoto(true);
    try {
      const blob = await resizeAndCompressImage(file, limits?.max_media_bytes);
      const res = await uploadMedia(blob, "avatar");
      setAvatarUrl(res.url);
      hapticNotification("success");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = err instanceof Error && err.message ? err.message : "Не удалось загрузить изображение";
      setError(msg);
      toast(msg, "error");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleCancel = () => {
    if (saving || (edited.current && !window.confirm("Отменить изменения профиля?"))) return;
    navigate("/cabinet/profile", { replace: true });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || uploadingPhoto) return;
    setError(null);

    if (!displayName.trim()) {
      const msg = "Введите имя игрока";
      setError(msg);
      toast(msg, "error");
      return;
    }

    if (shirt && !/^[1-9]\d?$/.test(shirt)) {
      setError("Номер игрока от 1 до 99");
      setPreview(false);
      return;
    }
    const payload = {
      display_name: displayName.trim(),
      city: city.trim() || null,
      bio: bio.trim() || null,
      avatar_url: avatarUrl.trim() || null,
      player_profile: {
        shirt_number: shirt ? Number(shirt) : null,
        flank,
        card_club: clubId,
        primary_position: primaryPosition || null,
        secondary_positions: secondaryPositions.filter((p) => p !== primaryPosition),
        preferred_foot: preferredFoot || null,
      },
    };

    setSaving(true);
    try {
      await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      await refreshUser();
      registerCities([payload.city]);
      hapticNotification("success");
      toast("Профиль сохранён");
      navigate("/cabinet/profile", { replace: true });
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = formatAuthError(err, "Не удалось сохранить профиль");
      setError(msg);
      toast(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="fb-skin player-screen">
      <form className="player-sheet pf-edit" onChangeCapture={markEdited} onSubmit={handleSubmit} noValidate>
        <header>
          <button type="button" onClick={handleCancel}>
            Отмена
          </button>
          <h1>Моя карточка</h1>
          <button type="button" onClick={() => setPreview(!preview)}>
            {preview ? "Правка" : "Вид"}
          </button>
        </header>
        <div className="player-scroll">
          <PlayerCard
            name={previewName}
            avatar={avatarUrl}
            club={primaryClub?.name}
            data={sport.data}
            profile={{
              primary_position: primaryPosition || null,
              secondary_positions: secondaryPositions,
              preferred_foot: preferredFoot || null,
              shirt_number: Number(shirt) || null,
              flank,
            }}
            edit={
              preview
                ? undefined
                : (field) => {
                    if (field === "photo") fileInputRef.current?.click();
                    else if (field === "position")
                      positionSectionRef.current?.scrollIntoView({ block: "center" });
                    else document.getElementById("edit-" + field)?.focus();
                  }
            }
          />
          <fieldset className="pc-fields" hidden={preview} disabled={saving}>
            <h3>Данные игрока</h3>
            <label>
              Игровой номер
              <input
                id="edit-number"
                inputMode="numeric"
                value={shirt}
                maxLength={2}
                placeholder="Без номера"
                onChange={(e) => setShirt(e.target.value)}
              />
            </label>
            <label>
              Клуб
              <select
                id="edit-club"
                value={primaryClub?.id || ""}
                onChange={(e) => setClubId(e.target.value || null)}
              >
                <option value="">Без клуба</option>
                {activeClubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              aria-label="Загрузить фото профиля"
              onChange={handlePhotoSelect}
            />
            <div className="pf-links">
              <button type="button" disabled={saving} onClick={() => setPanel("sport")}>
                Футбольные настройки, Telegram и доступ клубов
              </button>
              <button type="button" disabled={saving} onClick={() => setPanel("directory")}>
                Игровое имя, видимость и свободное время
              </button>
            </div>
            <div className="games-buttons">
              <button
                className="games-secondary"
                type="button"
                disabled={saving || uploadingPhoto}
                onClick={() => fileInputRef.current?.click()}
              >
                <Camera size={18} />
                {uploadingPhoto ? "Загрузка…" : "Сменить фото"}
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  className="pf-icon"
                  aria-label="Убрать фото"
                  title="Убрать фото"
                  disabled={saving || uploadingPhoto}
                  onClick={() => {
                    markEdited();
                    setAvatarUrl("");
                  }}
                >
                  <Trash2 size={17} />
                </button>
              )}
            </div>
            <div className="pf-inputs">
              <label>
                Имя игрока
                <input
                  id="edit-name"
                  name="display_name"
                  required
                  maxLength={limits?.max_display_name_length}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ваше имя"
                  disabled={saving}
                />
              </label>
              <label>
                Город
                <input
                  name="city"
                  maxLength={limits?.max_city_length}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Ваш город"
                  disabled={saving}
                />
              </label>
            </div>
            <div id="position" ref={positionSectionRef} role="group" aria-label="Основная позиция">
              Позиция на поле · атака →
              <small aria-live="polite">
                {primaryPosition &&
                  POSITION_LABELS[primaryPosition] +
                    (flank === "left" ? " слева" : flank === "right" ? " справа" : " по центру")}
              </small>
              <div className="pc-pitch">
                {(["GK", "DEF", "DEF", "MID", "MID", "MID", "FWD"] as const).map((pos, i) => {
                  const side = i === 1 || i === 3 ? "left" : i === 2 || i === 5 ? "right" : null;
                  const active = primaryPosition === pos && (flank || null) === side;
                  return (
                    <button
                      type="button"
                      key={i}
                      aria-pressed={active}
                      aria-label={
                        POSITION_LABELS[pos] + (side === "left" ? " слева" : side ? " справа" : " в центре")
                      }
                      style={{
                        left: [10, 27, 27, 50, 50, 50, 89][i] + "%",
                        top: [50, 26, 74, 21, 50, 79, 50][i] + "%",
                      }}
                      onClick={() => {
                        markEdited();
                        setFlank(side);
                        setPrimaryPosition(pos);
                        setSecondaryPositions((old) => old.filter((p) => p !== pos));
                      }}
                    >
                      {active ? shirt || "✓" : ""}
                    </button>
                  );
                })}
              </div>
              <div className="pf-options">
                {ALL_POSITIONS.map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    aria-pressed={primaryPosition === pos}
                    disabled={saving}
                    onClick={() => handleSelectPrimary(pos)}
                  >
                    {POSITION_LABELS[pos]}
                  </button>
                ))}
              </div>
            </div>
            <div role="group" aria-label="Дополнительные позиции">
              Другие позиции{" "}
              {limits && (
                <small>
                  {secondaryPositions.length} из {limits.max_secondary_positions}
                </small>
              )}
              <div className="pf-options">
                {ALL_POSITIONS.map((pos) => {
                  const checked = secondaryPositions.includes(pos);
                  return (
                    <button
                      key={pos}
                      type="button"
                      aria-pressed={checked}
                      disabled={
                        saving ||
                        primaryPosition === pos ||
                        (!checked && (!limits || secondaryPositions.length >= limits.max_secondary_positions))
                      }
                      onClick={() => handleToggleSecondary(pos)}
                    >
                      {POSITION_LABELS[pos]}
                    </button>
                  );
                })}
              </div>
            </div>
            <div role="group" aria-label="Рабочая нога">
              Рабочая нога
              <div className="pf-options">
                {FOOT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={preferredFoot === opt.value}
                    disabled={saving}
                    onClick={() => {
                      markEdited();
                      setPreferredFoot(opt.value);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <label>
              <span>
                О себе{" "}
                {limits && (
                  <small>
                    {bio.length} из {limits.max_bio_length}
                  </small>
                )}
              </span>
              <textarea
                name="bio"
                rows={3}
                maxLength={limits?.max_bio_length}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Расскажите о своей игре или стиле"
                disabled={saving}
              />
            </label>
          </fieldset>
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="fb-primary" disabled={saving || uploadingPhoto}>
            <Check size={18} />
            {saving ? "Сохраняем…" : "Сохранить"}
          </button>
        </footer>
      </form>
      {panel === "sport" && sport.data?.settings ? (
        <FootballSettings
          settings={sport.data.settings}
          clubs={sport.data.clubs}
          refresh={sport.refresh}
          close={close}
        />
      ) : (
        <ModalSheet
          open={!!panel}
          onClose={() => {
            if (!busy) close();
          }}
          className="games-sheet calls-sheet directory-sheet"
          title={panel === "sport" ? "Футбольные настройки" : "Карточка игрока"}
        >
          {panel === "directory" && directory.data ? (
            <fieldset disabled={busy}>
              <DirectorySettings me={directory.data} run={run} done={close} embedded />
            </fieldset>
          ) : sport.loading || directory.loading ? (
            <LoadingState />
          ) : (
            <ErrorState retry={panel === "sport" ? sport.refresh : directory.refresh}>
              {sport.error || directory.error || "Настройки недоступны"}
            </ErrorState>
          )}
        </ModalSheet>
      )}
    </main>
  );
}
