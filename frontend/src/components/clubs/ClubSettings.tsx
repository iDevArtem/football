import { useState, useId, type FormEvent, type Dispatch, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import { Archive, Check } from "lucide-react";
import { apiRequest } from "../../api/client";
import { type ClubDetail, type ClubVisibility } from "../../types/domain";
import { useAppConfig } from "../../hooks/useAppConfig";
import { useTelegram } from "../../hooks/useTelegram";
import { settingsDraft, settingsPayload, type SettingsDraft } from "./settings";
import { ModalSheet } from "../ui/ModalSheet";
import { ClubCrest } from "../ui/ClubCrest";
import { ImageUploadField } from "../ui/ImageUploadField";
import { useToast } from "../ui/ToastContext";

export function ClubSettings({ club, changes, setChanges, saved }: {
  club: ClubDetail;
  changes: SettingsDraft | null;
  setChanges: Dispatch<SetStateAction<SettingsDraft | null>>;
  saved: (updated: ClubDetail) => void;
}) {
  const { limits } = useAppConfig();
  const navigate = useNavigate();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const clubId = club.id;
  const settingsIdPrefix = useId();
  const draft = changes ?? settingsDraft(club);
  function update(patch: Partial<SettingsDraft>) {
    setChanges(prev => ({ ...(prev ?? settingsDraft(club)), ...patch }));
  }
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    const payload = settingsPayload(draft, limits);
    if (typeof payload === "string") return setSettingsError(payload);
    setSettingsError(null);
    setSavingSettings(true);
    try {
      const updated = await apiRequest<ClubDetail>("/clubs/" + encodeURIComponent(clubId), {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      saved(updated);
      setChanges(current => current === changes ? null : current);
      hapticNotification("success");
      toast("Настройки сохранены");
    } catch (err: unknown) {
      hapticNotification("error");
      setSettingsError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось сохранить настройки клуба"
      );
    } finally {
      setSavingSettings(false);
    }
  }

  const handleArchiveClub = async () => {
    setArchiving(true);
    setArchiveError(null);
    try {
      await apiRequest(`/clubs/${encodeURIComponent(clubId)}`, {
        method: "DELETE",
      });
      hapticNotification("success");
      toast("Клуб в архиве");
      navigate("/cabinet/clubs", { replace: true });
    } catch (err: unknown) {
      hapticNotification("error");
      setArchiveError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось архивировать клуб"
      );
    } finally {
      setArchiving(false);
    }
  };

  return (
    <>
      <div className="cl-stack">
        <form
          onSubmit={handleSaveSettings}
          className="panel cl-stack"
        >
          <h2>Настройки клуба</h2>

          <div className="cl-stack-sm">
            <ImageUploadField
              label="Эмблема"
              scope="club_logo"
              currentUrl={draft.logoUrl}
              previewNode={
                <ClubCrest
                  clubId={club.id}
                  name={draft.name || club.name}
                  logoUrl={draft.logoUrl}
                  size={58}
                />
              }
              onUploaded={(url) => {
                update({ logoUrl: url });
                toast("Эмблема загружена — сохраните настройки");
              }}
            />
            {draft.logoUrl ? (
              <div>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={savingSettings}
                  onClick={() => update({ logoUrl: null })}
                >
                  Сбросить эмблему
                </button>
              </div>
            ) : null}
          </div>

          <label
            className="cl-field"
            htmlFor={`${settingsIdPrefix}-name`}
          >
            <span>Название клуба</span>
            <input
              id={`${settingsIdPrefix}-name`}
              name="name"
              type="text"
              value={draft.name}
              onChange={(e) => update({ name: e.target.value })}
              maxLength={limits?.max_club_name_length}
              placeholder="Например, ФК Север"
              required
              disabled={savingSettings}
            />
          </label>

          <div className="cl-grid">
            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-slug`}
            >
              <span>Короткий адрес</span>
              <input
                id={`${settingsIdPrefix}-slug`}
                name="slug"
                type="text"
                value={draft.slug}
                onChange={(e) => update({ slug: e.target.value })}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                title="Строчные латинские буквы, цифры и дефисы"
                placeholder="fc-north"
                maxLength={limits?.max_slug_length}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                disabled={savingSettings}
              />
            </label>

            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-city`}
            >
              <span>Город</span>
              <input
                id={`${settingsIdPrefix}-city`}
                name="city"
                type="text"
                value={draft.city}
                onChange={(e) => update({ city: e.target.value })}
                maxLength={limits?.max_city_length}
                placeholder="Киев"
                disabled={savingSettings}
              />
            </label>
          </div>

          <label
            className="cl-field"
            htmlFor={`${settingsIdPrefix}-visibility`}
          >
            <span>Доступ</span>
            <select
              id={`${settingsIdPrefix}-visibility`}
              name="visibility"
              value={draft.visibility}
              onChange={(e) =>
                update({ visibility: e.target.value as ClubVisibility })
              }
              disabled={savingSettings}
            >
              <option value="public">Публичный · по заявке</option>
              <option value="private">Закрытый · по приглашению</option>
            </select>
          </label>

          <label
            className="cl-field"
            htmlFor={`${settingsIdPrefix}-desc`}
          >
            <span>Описание</span>
            <textarea
              id={`${settingsIdPrefix}-desc`}
              name="description"
              rows={3}
              maxLength={limits?.max_description_length}
              value={draft.description}
              onChange={(e) => update({ description: e.target.value })}
              disabled={savingSettings}
            />
          </label>

          <h3 className="cl-belt">Домашняя площадка</h3>
          <div className="cl-grid">
            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-loc-title`}
            >
              <span>Название площадки</span>
              <input
                id={`${settingsIdPrefix}-loc-title`}
                name="location_title"
                type="text"
                value={draft.locTitle}
                onChange={(e) => update({ locTitle: e.target.value })}
                maxLength={limits?.max_location_title_length}
                placeholder="Арена Спорт"
                disabled={savingSettings}
              />
            </label>

            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-loc-address`}
            >
              <span>Адрес</span>
              <input
                id={`${settingsIdPrefix}-loc-address`}
                name="location_address"
                type="text"
                value={draft.locAddress}
                onChange={(e) => update({ locAddress: e.target.value })}
                maxLength={limits?.max_address_length}
                placeholder="ул. Спортивная, 1"
                disabled={savingSettings}
              />
            </label>
          </div>

          <div className="cl-grid">
            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-loc-lat`}
            >
              <span>Широта</span>
              <input
                id={`${settingsIdPrefix}-loc-lat`}
                name="location_latitude"
                type="number"
                step="any"
                min={-90}
                max={90}
                value={draft.locLat}
                onChange={(e) => update({ locLat: e.target.value })}
                placeholder="48.5079"
                disabled={savingSettings}
              />
            </label>

            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-loc-lng`}
            >
              <span>Долгота</span>
              <input
                id={`${settingsIdPrefix}-loc-lng`}
                name="location_longitude"
                type="number"
                step="any"
                min={-180}
                max={180}
                value={draft.locLng}
                onChange={(e) => update({ locLng: e.target.value })}
                placeholder="32.2623"
                disabled={savingSettings}
              />
            </label>
          </div>

          <h3 className="cl-belt">Параметры новых игр</h3>
          <div className="cl-grid">
            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-max`}
            >
              <span>Игроков в основе</span>
              <input
                id={`${settingsIdPrefix}-max`}
                name="default_max_players"
                type="number"
                min={limits?.min_players}
                max={limits?.max_players}
                step={1}
                value={draft.maxPlayers}
                onChange={(e) => update({ maxPlayers: e.target.value })}
                required
                disabled={savingSettings}
              />
            </label>

            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-duration`}
            >
              <span>Длительность, мин</span>
              <input
                id={`${settingsIdPrefix}-duration`}
                name="default_duration_minutes"
                type="number"
                min={limits?.min_duration_minutes}
                max={limits?.max_duration_minutes}
                step={1}
                value={draft.duration}
                onChange={(e) => update({ duration: e.target.value })}
                required
                disabled={savingSettings}
              />
            </label>

            <label
              className="cl-field"
              htmlFor={`${settingsIdPrefix}-rate`}
            >
              <span>Аренда, ₴/час</span>
              <input
                id={`${settingsIdPrefix}-rate`}
                name="default_hourly_rate"
                type="number"
                min={limits?.min_hourly_rate}
                max={limits?.max_hourly_rate}
                step={1}
                value={draft.rate}
                onChange={(e) => update({ rate: e.target.value })}
                required
                disabled={savingSettings}
              />
            </label>
          </div>

          {settingsError ? (
            <p className="red" role="alert">
              {settingsError}
            </p>
          ) : null}

          <div>
            <button
              type="submit"
              className="btn primary"
              disabled={savingSettings}
            >
              <Check
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>
                {savingSettings ? "Сохраняем..." : "Сохранить изменения"}
              </span>
            </button>
          </div>
        </form>

        <div className="panel cl-danger cl-stack-sm">
          <h3>Архивация</h3>
          <p className="cl-minor muted">
            Клуб исчезнет из каталога и списка активных клубов.
          </p>
          <div>
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                setArchiveError(null);
                setConfirmArchiveOpen(true);
              }}
            >
              <Archive
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Архивировать клуб</span>
            </button>
          </div>
        </div>
      </div>
      <ModalSheet
        className="games-sheet club-sheet"
        open={confirmArchiveOpen}
        onClose={() => {
          if (!archiving) setConfirmArchiveOpen(false);
        }}
        title="Архивировать клуб?"
      >
        <div className="cl-stack">
          <p className="muted cl-peel">
            «{club.name}» больше не будет доступен участникам в списке активных
            клубов.
          </p>
          {archiveError ? (
            <p className="red" role="alert">
              {archiveError}
            </p>
          ) : null}
          <div className="cl-actions">
            <button
              type="button"
              className="btn danger"
              disabled={archiving}
              onClick={() => void handleArchiveClub()}
            >
              {archiving ? "Архивируем..." : "Архивировать"}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={archiving}
              onClick={() => setConfirmArchiveOpen(false)}
            >
              Назад
            </button>
          </div>
        </div>
      </ModalSheet>
    </>
  );
}
