import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Camera,
  Check,
  Footprints,
  MapPin,
  Quote,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { apiRequest, uploadMedia } from "../api/client";
import { PlayerShieldCard } from "../components/PlayerShieldCard";
import { FOOT_LABELS, POSITION_LABELS } from "../components/ui/Badges";
import {
  ALLOWED_MIME_TYPES,
  resizeAndCompressImage,
} from "../components/ui/ImageUploadField";
import { PlayerAvatar } from "../components/ui/PlayerAvatar";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useCityFilter } from "../hooks/useCityFilter";
import { useTelegram } from "../hooks/useTelegram";
import type {
  ClubSummary,
  PositionCode,
  PreferredFoot,
  User,
} from "../types/domain";
import { formatAuthError } from "../utils/authErrors";
import "../styles/players.css";
import "../styles/profile-edit.css";

const ALL_POSITIONS: PositionCode[] = ["GK", "DEF", "MID", "FWD"];

const FOOT_OPTIONS: ReadonlyArray<{ value: PreferredFoot | ""; label: string }> =
  [
    { value: "", label: "Не указана" },
    { value: "right", label: "Правая" },
    { value: "left", label: "Левая" },
    { value: "both", label: "Обе" },
  ];

function resolveFallbackName(profile: User | null): string {
  if (!profile) return "Игрок";
  return (
    profile.display_name ||
    [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
    "Игрок"
  );
}

export function ProfileEditPage() {
  const { limits } = useAppConfig();
  const { user, refreshUser } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const { registerCities } = useCityFilter();
  const navigate = useNavigate();
  const location = useLocation();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const positionSectionRef = useRef<HTMLDivElement>(null);
  const hydratedRef = useRef(false);

  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [displayName, setDisplayName] = useState(() =>
    resolveFallbackName(user)
  );
  const [city, setCity] = useState(() => user?.city || "");
  const [bio, setBio] = useState(() => user?.bio || "");
  const [avatarUrl, setAvatarUrl] = useState(() => user?.avatar_url || "");
  const [primaryPosition, setPrimaryPosition] = useState<PositionCode | "">(
    () => user?.player_profile?.primary_position || ""
  );
  const [secondaryPositions, setSecondaryPositions] = useState<PositionCode[]>(
    () => {
      const curPrimary = user?.player_profile?.primary_position || "";
      return (user?.player_profile?.secondary_positions || [])
        .filter((p) => p !== curPrimary);
    }
  );
  const [preferredFoot, setPreferredFoot] = useState<PreferredFoot | "">(
    () => user?.player_profile?.preferred_foot || ""
  );

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      apiRequest<User>("/users/me/profile"),
      apiRequest<ClubSummary[]>("/clubs/my"),
    ]).then(([profileRes, clubsRes]) => {
      if (cancelled) return;
      if (profileRes.status === "fulfilled" && !hydratedRef.current) {
        const data = profileRes.value;
        hydratedRef.current = true;
        const curPrimary = data.player_profile?.primary_position || "";
        setDisplayName(data.display_name || resolveFallbackName(data));
        setCity(data.city || "");
        setBio(data.bio || "");
        setAvatarUrl(data.avatar_url || "");
        setPrimaryPosition(curPrimary);
        setSecondaryPositions(
          (data.player_profile?.secondary_positions || [])
            .filter((p) => p !== curPrimary)
        );
        setPreferredFoot(data.player_profile?.preferred_foot || "");
        registerCities([data.city]);
      }
      if (clubsRes.status === "fulfilled") {
        setClubs(clubsRes.value);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [registerCities]);

  useEffect(() => {
    if (location.hash === "#position" && positionSectionRef.current) {
      const timer = window.setTimeout(() => {
        positionSectionRef.current?.scrollIntoView({
          behavior: "smooth",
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
  const previewFootLabel = preferredFoot
    ? FOOT_LABELS[preferredFoot]
    : "Не указана";

  const activeClubs = clubs.filter(
    (c) => (c.my_status ?? c.status) === "active"
  );
  const primaryClub = activeClubs[0] ?? null;
  const primaryClubRoles = primaryClub
    ? primaryClub.my_roles?.length
      ? primaryClub.my_roles
      : primaryClub.roles
    : null;

  const handleSelectPrimary = (pos: PositionCode) => {
    const next = primaryPosition === pos ? "" : pos;
    setPrimaryPosition(next);
    if (next) {
      setSecondaryPositions((prev) => prev.filter((item) => item !== next));
    }
  };

  const handleToggleSecondary = (pos: PositionCode) => {
    if (pos === primaryPosition) return;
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
      toast(msg);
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
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить изображение";
      setError(msg);
      toast(msg);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleCancel = () => {
    if (saving) return;
    navigate("/cabinet/profile");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!displayName.trim()) {
      const msg = "Введите имя игрока";
      setError(msg);
      toast(msg);
      return;
    }

    const payload = {
      display_name: displayName.trim(),
      city: city.trim() || null,
      bio: bio.trim() || null,
      avatar_url: avatarUrl.trim() || null,
      player_profile: {
        primary_position: primaryPosition || null,
        secondary_positions: secondaryPositions
          .filter((p) => p !== primaryPosition),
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
      toast(msg);
    } finally {
      setSaving(false);
    }
  };

  const renderPhotoControls = (showAvatarThumb: boolean) => (
    <div
      className={
        showAvatarThumb ? "pe-photo-bar is-desktop" : "pe-photo-bar is-mobile"
      }
    >
      {showAvatarThumb ? (
        <div className="pe-avatar-ring">
          <PlayerAvatar
            name={previewName}
            avatarUrl={avatarUrl || null}
            size={52}
          />
        </div>
      ) : null}

      <button
        type="button"
        className="pe-skew-outline-btn"
        disabled={uploadingPhoto || saving}
        onClick={() => fileInputRef.current?.click()}
      >
        <span>
          <Camera size={16} strokeWidth={2} aria-hidden="true" />
          <span>{uploadingPhoto ? "Загрузка..." : "Сменить фото"}</span>
        </span>
      </button>

      {avatarUrl ? (
        <button
          type="button"
          className="pe-remove-photo"
          disabled={uploadingPhoto || saving}
          onClick={() => setAvatarUrl("")}
        >
          <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
          <span>Удалить фото</span>
        </button>
      ) : null}
    </div>
  );

  const renderTelemetryBar = (compact: boolean) => (
    <div className={`pe-telemetry${compact ? " is-compact" : ""}`}>
      <div className="pe-telemetry-inner">
        <div className="pe-tel-sec">
          {secondaryPositions.length > 0 ? (
            secondaryPositions.map((pos) => (
              <span key={pos} className="pe-sec-pill">
                <span>{pos}</span>
              </span>
            ))
          ) : (
            <span className="pe-tel-muted">—</span>
          )}
          {!compact ? (
            <span className="pe-tel-caption">
              {secondaryPositions.length > 1 ? "Доп. позиции" : "Доп. позиция"}
            </span>
          ) : null}
        </div>

        <span className="pe-tel-sep" aria-hidden="true" />

        <div className="pe-tel-foot">
          <Footprints size={15} strokeWidth={2} aria-hidden="true" />
          <span>{previewFootLabel}</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="pe-sr-only"
        tabIndex={-1}
        aria-label="Загрузить фото профиля"
        onChange={handlePhotoSelect}
      />

      <div className="pe-shell">
        <header className="pe-header">
          <h1 className="pe-title">
            <span className="pe-slashes">//</span>
            <span>ИЗМЕНИТЬ</span>
            <em>ПРОФИЛЬ</em>
          </h1>
        </header>

        <aside className="pe-stage" aria-label="Предпросмотр карточки игрока">
          <div className="pe-card-wrap">
            <PlayerShieldCard
              name={previewName}
              avatarUrl={avatarUrl || null}
              primaryPosition={primaryPosition || null}
              secondaryPositions={secondaryPositions}
              preferredFoot={preferredFoot || null}
              city={city}
              club={
                primaryClub
                  ? {
                      id: primaryClub.id,
                      name: primaryClub.name,
                      logoUrl: primaryClub.logo_url,
                    }
                  : null
              }
              roles={primaryClubRoles}
            />
          </div>

          <div className="pe-stage-desktop-meta">
            {renderTelemetryBar(false)}

            {bio.trim() ? (
              <div className="pe-quote">
                <i aria-hidden="true" />
                <div className="pe-quote-body">
                  <Quote size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span>{bio.trim()}</span>
                </div>
                <i aria-hidden="true" />
              </div>
            ) : null}
          </div>

          <div className="pe-stage-mobile-side">
            {renderPhotoControls(false)}
            {renderTelemetryBar(true)}
          </div>
        </aside>

        <form className="pe-form" onSubmit={handleSubmit}>
          <div className="pe-desktop-photo">{renderPhotoControls(true)}</div>

          <div className="pe-row2">
            <label className="pe-field">
              <span className="pe-field-label">
                <UserIcon size={14} strokeWidth={2.1} aria-hidden="true" />
                <span>Имя игрока</span>
              </span>
              <span className="pe-skew-input">
                <input
                  type="text"
                  name="display_name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={limits?.max_display_name_length}
                  placeholder="Ваше имя"
                  required
                  disabled={saving}
                />
              </span>
            </label>

            <label className="pe-field">
              <span className="pe-field-label">
                <MapPin size={14} strokeWidth={2.1} aria-hidden="true" />
                <span>Город</span>
              </span>
              <span className="pe-skew-input">
                <input
                  type="text"
                  name="city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  maxLength={limits?.max_city_length}
                  placeholder="Киев"
                  disabled={saving}
                />
              </span>
            </label>
          </div>

          {/* Primary Position */}
          <div className="pe-section" id="position" ref={positionSectionRef}>
            <div className="pe-sec-head">
              <span className="pe-slashes">//</span>
              <h2>ОСНОВНАЯ ПОЗИЦИЯ</h2>
              <i aria-hidden="true" />
            </div>

            <div
              className="pe-pos-grid"
              role="radiogroup"
              aria-label="Основная позиция"
            >
              {ALL_POSITIONS.map((pos) => {
                const isActive = primaryPosition === pos;
                return (
                  <button
                    key={pos}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    disabled={saving}
                    className={`pe-pos-card${isActive ? " is-active" : ""}`}
                    onClick={() => handleSelectPrimary(pos)}
                  >
                    <span className="pe-pos-inner">
                      <strong>{pos}</strong>
                      <span>{POSITION_LABELS[pos]}</span>
                      {isActive ? (
                        <Check
                          size={14}
                          strokeWidth={3}
                          className="pe-check-corner"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Secondary Positions */}
          <div className="pe-section">
            <div className="pe-sec-head">
              <span className="pe-slashes">//</span>
              <h2>ДОПОЛНИТЕЛЬНЫЕ ПОЗИЦИИ</h2>
              <i aria-hidden="true" />
              <span className="pe-counter">{secondaryPositions.length}{limits && `/${limits.max_secondary_positions}`}</span>
            </div>

            <div className="pe-pill-grid">
              {ALL_POSITIONS.map((pos) => {
                const isPrimary = pos === primaryPosition;
                const isChecked = secondaryPositions.includes(pos);
                const limitReached = !isChecked && (!limits || secondaryPositions.length >= limits.max_secondary_positions);
                return (
                  <button
                    key={pos}
                    type="button"
                    aria-pressed={isChecked}
                    disabled={saving || isPrimary || limitReached}
                    className={`pe-skew-pill is-cyan${isChecked ? " is-active" : ""}${isPrimary ? " is-locked" : ""}`}
                    onClick={() => handleToggleSecondary(pos)}
                  >
                    <span className="pe-pill-inner">
                      <span>{pos}</span>
                      {isChecked ? (
                        <Check
                          size={13}
                          strokeWidth={3}
                          className="pe-pill-check"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Preferred Foot */}
          <div className="pe-section">
            <div className="pe-sec-head">
              <span className="pe-slashes">//</span>
              <h2>РАБОЧАЯ НОГА</h2>
              <i aria-hidden="true" />
            </div>

            <div
              className="pe-pill-grid"
              role="radiogroup"
              aria-label="Рабочая нога"
            >
              {FOOT_OPTIONS.map((opt) => {
                const isActive = preferredFoot === opt.value;
                return (
                  <button
                    key={opt.value || "none"}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    disabled={saving}
                    className={`pe-skew-pill is-gold${isActive ? " is-active" : ""}`}
                    onClick={() => setPreferredFoot(opt.value)}
                  >
                    <span className="pe-pill-inner">
                      <span>{opt.label}</span>
                      {isActive ? (
                        <Check
                          size={13}
                          strokeWidth={3}
                          className="pe-pill-check"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bio */}
          <div className="pe-section">
            <div className="pe-sec-head">
              <span className="pe-slashes">//</span>
              <h2>О СЕБЕ</h2>
              <i aria-hidden="true" />
              <span className="pe-counter">{bio.length}{limits && `/${limits.max_bio_length}`}</span>
            </div>

            <textarea
              name="bio"
              className="pe-textarea"
              rows={3}
              maxLength={limits?.max_bio_length}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Расскажите о своей игре, стиле или прозвище"
              disabled={saving}
            />
          </div>

          {error ? (
            <small className="pe-error" role="alert">
              {error}
            </small>
          ) : null}

          <div className="pe-actions">
            <button
              type="submit"
              className="pe-action-btn is-gold"
              disabled={saving || uploadingPhoto}
            >
              <span>
                <Check size={19} strokeWidth={2.8} aria-hidden="true" />
                <span>{saving ? "СОХРАНЕНИЕ..." : "СОХРАНИТЬ"}</span>
              </span>
            </button>

            <button
              type="button"
              className="pe-action-btn is-dark"
              onClick={handleCancel}
              disabled={saving}
            >
              <span>ОТМЕНА</span>
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
