import type { FormEvent } from "react";
import {
  Check,
  Footprints,
  MapPin,
  Quote,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import type {
  ClubRole,
  PositionCode,
  PreferredFoot,
} from "../types/domain";
import {
  PlayerShieldCard,
  type PlayerShieldCardClub,
} from "./PlayerShieldCard";
import { FOOT_LABELS, POSITION_LABELS } from "./ui/Badges";
import { ImageUploadField } from "./ui/ImageUploadField";
import { ModalSheet } from "./ui/ModalSheet";
import { PlayerAvatar } from "./ui/PlayerAvatar";

export type ProfileEditMode = "edit" | "position" | null;

const ALL_POSITIONS: PositionCode[] = ["GK", "DEF", "MID", "FWD"];

const FOOT_OPTIONS: ReadonlyArray<{ value: PreferredFoot | ""; label: string }> = [
  { value: "", label: "Не указана" },
  { value: "right", label: "Правая" },
  { value: "left", label: "Левая" },
  { value: "both", label: "Обе" },
];

export interface ProfileEditorModalProps {
  mode: ProfileEditMode;
  saving: boolean;
  error: string | null;
  fallbackDisplayName: string;
  displayName: string;
  city: string;
  bio: string;
  avatarUrl: string;
  primaryPosition: PositionCode | "";
  secondaryPositions: PositionCode[];
  preferredFoot: PreferredFoot | "";
  club: PlayerShieldCardClub | null;
  roles: (ClubRole | string)[] | null;
  onDisplayNameChange: (value: string) => void;
  onCityChange: (value: string) => void;
  onBioChange: (value: string) => void;
  onAvatarUrlChange: (value: string) => void;
  onPrimaryPositionChange: (value: PositionCode | "") => void;
  onToggleSecondaryPosition: (pos: PositionCode) => void;
  onPreferredFootChange: (value: PreferredFoot | "") => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function ProfileEditorModal({
  mode,
  saving,
  error,
  fallbackDisplayName,
  displayName,
  city,
  bio,
  avatarUrl,
  primaryPosition,
  secondaryPositions,
  preferredFoot,
  club,
  roles,
  onDisplayNameChange,
  onCityChange,
  onBioChange,
  onAvatarUrlChange,
  onPrimaryPositionChange,
  onToggleSecondaryPosition,
  onPreferredFootChange,
  onSubmit,
  onClose,
}: ProfileEditorModalProps) {
  const isFullEdit = mode === "edit";
  const previewName = displayName.trim() || fallbackDisplayName;
  const previewFootLabel = preferredFoot ? FOOT_LABELS[preferredFoot] : "Не указана";

  return (
    <ModalSheet
      open={mode !== null}
      onClose={() => {
        if (!saving) onClose();
      }}
      wide
      className="pl-arena-sheet"
      ariaLabel={isFullEdit ? "Изменить профиль" : "Игровое амплуа"}
    >
      <div className="pl-ed-shell">
        <header className="pl-ed-header">
          <div className="pl-ed-kicker">КАРТОЧКА ИГРОКА · ПРЕВЬЮ</div>
          <h2 className="pl-ed-title">
            <span className="pl-slashes">//</span>
            <span>{isFullEdit ? "ИЗМЕНИТЬ" : "ИГРОВОЕ"}</span>
            <em>{isFullEdit ? "ПРОФИЛЬ" : "АМПЛУА"}</em>
          </h2>
        </header>

        <div className="pl-ed-layout">
          {/* Live Shield Card Stage */}
          <aside className="pl-ed-stage" aria-label="Предпросмотр карточки игрока">
            <div className="pl-ed-card-wrap">
              <PlayerShieldCard
                name={previewName}
                avatarUrl={avatarUrl || null}
                primaryPosition={primaryPosition || null}
                secondaryPositions={secondaryPositions}
                preferredFoot={preferredFoot || null}
                city={city}
                club={club}
                roles={roles}
              />
            </div>

            <div className="pl-ed-telemetry">
              <div className="pl-ed-tel-row">
                <span className="pl-ed-tel-label">Доп. позиции</span>
                <div className="pl-ed-tel-pills">
                  {secondaryPositions.length > 0 ? (
                    secondaryPositions.map((pos) => (
                      <span key={pos} className="pl-ed-mini-badge">
                        {pos}
                      </span>
                    ))
                  ) : (
                    <span className="pl-ed-tel-muted">—</span>
                  )}
                </div>
              </div>

              <div className="pl-ed-tel-row">
                <span className="pl-ed-tel-label">Рабочая нога</span>
                <span className="pl-ed-tel-val">
                  <Footprints size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{previewFootLabel}</span>
                </span>
              </div>

              {isFullEdit && bio.trim() ? (
                <div className="pl-ed-tel-bio">
                  <Quote size={13} strokeWidth={2} aria-hidden="true" />
                  <span>{bio.trim()}</span>
                </div>
              ) : null}
            </div>
          </aside>

          {/* Game-Styled Form */}
          <form id="pl-editor" className="pl-ed-form" onSubmit={onSubmit}>
            {isFullEdit ? (
              <>
                <div className="pl-ed-avatar-panel">
                  <ImageUploadField
                    label="Аватар"
                    scope="avatar"
                    currentUrl={avatarUrl || null}
                    previewNode={
                      <PlayerAvatar
                        name={previewName}
                        avatarUrl={avatarUrl || null}
                        size={54}
                      />
                    }
                    onUploaded={onAvatarUrlChange}
                  />
                  {avatarUrl ? (
                    <button
                      type="button"
                      className="pl-ed-remove-photo"
                      onClick={() => onAvatarUrlChange("")}
                      disabled={saving}
                    >
                      <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                      <span>Удалить фото</span>
                    </button>
                  ) : null}
                </div>

                <div className="pl-ed-row2">
                  <label className="pl-ed-field">
                    <span className="pl-ed-label">
                      <UserIcon size={13} strokeWidth={2.2} aria-hidden="true" />
                      Имя игрока
                    </span>
                    <input
                      type="text"
                      name="name"
                      className="pl-ed-input"
                      value={displayName}
                      onChange={(e) => onDisplayNameChange(e.target.value)}
                      maxLength={80}
                      placeholder="Ваше имя"
                      required
                      disabled={saving}
                    />
                  </label>

                  <label className="pl-ed-field">
                    <span className="pl-ed-label">
                      <MapPin size={13} strokeWidth={2.2} aria-hidden="true" />
                      Город
                    </span>
                    <input
                      type="text"
                      name="city"
                      className="pl-ed-input"
                      value={city}
                      onChange={(e) => onCityChange(e.target.value)}
                      maxLength={100}
                      placeholder="Киев"
                      disabled={saving}
                    />
                  </label>
                </div>
              </>
            ) : null}

            {/* Primary Position Cards */}
            <div className="pl-ed-group">
              <div className="pl-ed-group-head">
                <span className="pl-ed-label">Основная позиция</span>
                {primaryPosition ? (
                  <span className="pl-ed-hint">
                    {POSITION_LABELS[primaryPosition]}
                  </span>
                ) : (
                  <span className="pl-ed-hint">Не выбрана</span>
                )}
              </div>
              <div
                className="pl-ed-pos-grid"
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
                      className={`pl-ed-pos-card${isActive ? " is-active" : ""}`}
                      onClick={() =>
                        onPrimaryPositionChange(
                          isActive && isFullEdit ? "" : pos
                        )
                      }
                    >
                      <strong>{pos}</strong>
                      <span>{POSITION_LABELS[pos]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Secondary Positions Chips */}
            <div className="pl-ed-group">
              <div className="pl-ed-group-head">
                <span className="pl-ed-label">Дополнительные позиции</span>
                <span className="pl-ed-counter">
                  {secondaryPositions.length}/3
                </span>
              </div>
              <div className="pl-ed-sec-grid">
                {ALL_POSITIONS.map((pos) => {
                  const isPrimary = pos === primaryPosition;
                  const isChecked = secondaryPositions.includes(pos);
                  const limitReached =
                    !isChecked && secondaryPositions.length >= 3;
                  return (
                    <button
                      key={pos}
                      type="button"
                      aria-pressed={isChecked}
                      disabled={saving || isPrimary || limitReached}
                      className={`pl-ed-chip${isChecked ? " is-active" : ""}${isPrimary ? " is-locked" : ""}`}
                      onClick={() => onToggleSecondaryPosition(pos)}
                    >
                      {pos}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Preferred Foot Segmented Pills */}
            <div className="pl-ed-group">
              <div className="pl-ed-group-head">
                <span className="pl-ed-label">Рабочая нога</span>
              </div>
              <div
                className="pl-ed-foot-grid"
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
                      className={`pl-ed-chip${isActive ? " is-active" : ""}`}
                      onClick={() => onPreferredFootChange(opt.value)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bio */}
            {isFullEdit ? (
              <label className="pl-ed-field">
                <span className="pl-ed-group-head">
                  <span className="pl-ed-label">О себе</span>
                  <span className="pl-ed-counter">{bio.length}/1000</span>
                </span>
                <textarea
                  name="bio"
                  className="pl-ed-textarea"
                  rows={3}
                  maxLength={1000}
                  value={bio}
                  onChange={(e) => onBioChange(e.target.value)}
                  placeholder="Расскажите о своей игре, стиле или прозвище"
                  disabled={saving}
                />
              </label>
            ) : null}

            {error ? (
              <small className="red" role="alert">
                {error}
              </small>
            ) : null}

            <div className="pl-ed-actions">
              <button
                type="submit"
                className="pl-skew-btn is-gold"
                disabled={saving}
              >
                <span>
                  <Check size={16} strokeWidth={2.5} aria-hidden="true" />
                  <span>{saving ? "СОХРАНЕНИЕ..." : "СОХРАНИТЬ"}</span>
                </span>
              </button>
              <button
                type="button"
                className="pl-skew-btn is-dark"
                onClick={onClose}
                disabled={saving}
              >
                <span>Отмена</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalSheet>
  );
}
