import { useState, type FormEvent } from "react";
import { Check, Trash2 } from "lucide-react";
import { apiRequest } from "../../api/client";
import type { FieldLimits, User } from "../../types/domain";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { formatAuthError as getErrorMessage } from "../../utils/authErrors";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { CoachCard } from "../CoachCard";

export function CoachSettings({ limits }: { limits: FieldLimits }) {
  const { user: profile, refreshUser } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const coach = profile.coach_profile;
  const [coachSpecialization, setCoachSpecialization] = useState(coach?.specialization ?? "");
  const [coachExperienceYears, setCoachExperienceYears] = useState(String(coach?.experience_years ?? ""));
  const [coachBio, setCoachBio] = useState(coach?.bio ?? "");
  const [coachError, setCoachError] = useState<string | null>(null);
  const [savingCoach, setSavingCoach] = useState(false);
  const [removeCoachModalOpen, setRemoveCoachModalOpen] = useState(false);

  function applyCoach(data: User) {
    setCoachSpecialization(data.coach_profile?.specialization || "");
    setCoachExperienceYears(String(data.coach_profile?.experience_years ?? ""));
    setCoachBio(data.coach_profile?.bio || "");
  }
  const hasSavedCoach = Boolean(
    profile.coach_profile?.specialization ||
    (profile.coach_profile?.experience_years !== null &&
      profile.coach_profile?.experience_years !== undefined) ||
    profile.coach_profile?.bio,
  );

  const [visible, setVisible] = useState(hasSavedCoach && profile.show_coach !== false);
  const parsedCoachYearsLive = (() => {
    const trimmed = coachExperienceYears.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 0 || n > limits?.max_experience_years) return null;
    return n;
  })();

  const handleSaveCoach = async (e: FormEvent) => {
    e.preventDefault();
    setCoachError(null);

    const spec = coachSpecialization.trim();
    if (!spec) {
      setCoachError("Укажите специализацию тренера");
      return;
    }

    const yearsRaw = coachExperienceYears.trim();
    const parsedExp = Number(yearsRaw);
    if (
      !yearsRaw ||
      !Number.isInteger(parsedExp) ||
      parsedExp < 0 ||
      parsedExp > limits?.max_experience_years
    ) {
      setCoachError(
        limits
          ? `Стаж должен быть целым числом от 0 до ${limits.max_experience_years} лет`
          : "Проверьте стаж",
      );
      return;
    }

    setSavingCoach(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          show_coach: visible,
          coach_profile: {
            specialization: spec,
            experience_years: parsedExp,
            bio: coachBio.trim() || null,
          },
        }),
      });
      applyCoach(updated);
      await refreshUser();
      hapticNotification("success");
      toast("Данные тренера сохранены");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = getErrorMessage(err, "Не удалось сохранить данные тренера");
      setCoachError(msg);
      toast(msg, "error");
    } finally {
      setSavingCoach(false);
    }
  };

  const handleRemoveCoach = async () => {
    setSavingCoach(true);
    setCoachError(null);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          show_coach: false,
          coach_profile: {
            specialization: null,
            experience_years: null,
            bio: null,
          },
        }),
      });
      applyCoach(updated);
      await refreshUser();
      hapticNotification("success");
      setVisible(false);
      setRemoveCoachModalOpen(false);
      toast("Блок тренера удалён");
    } catch (err: unknown) {
      hapticNotification("error");
      toast(getErrorMessage(err, "Не удалось удалить блок тренера"), "error");
    } finally {
      setSavingCoach(false);
    }
  };

  return (
    <>
      <form className="ac-form board-form" onSubmit={handleSaveCoach}>
        <h2>Карточка тренера</h2>
        <label className="ac-visibility">
          <input type="checkbox" checked={visible} disabled={savingCoach}
            onChange={e => setVisible(e.target.checked)} />
          Показывать в профиле игрока и в клубах
        </label>
        <small>Публикация услуг и проверка квалификации настраиваются отдельно.</small>
        <label className="field">
          Специализация
          <input
            type="text"
            name="specialty"
            value={coachSpecialization}
            onChange={(e) => setCoachSpecialization(e.target.value)}
            maxLength={limits?.max_specialization_length}
            required
            placeholder="Футзал, тактика"
            disabled={savingCoach}
          />
        </label>
        <label className="field">
          Стаж в годах
          <input
            type="number"
            name="years"
            value={coachExperienceYears}
            onChange={(e) => setCoachExperienceYears(e.target.value)}
            min={0}
            max={limits?.max_experience_years}
            step={1}
            required
            placeholder="5"
            disabled={savingCoach}
          />
        </label>
        <label className="field">
          О тренировках
          <textarea
            name="bio"
            rows={3}
            value={coachBio}
            onChange={(e) => setCoachBio(e.target.value)}
            maxLength={limits?.max_bio_length}
            placeholder="С кем вы работаете и как проходят занятия?"
            disabled={savingCoach}
          />
        </label>
        {coachError ? (
          <small className="red" role="alert">
            {coachError}
          </small>
        ) : null}
        <div className="row wrap">
          <button type="submit" className="btn primary" disabled={savingCoach}>
            <Check size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
            {savingCoach ? "Сохранение..." : "Сохранить"}
          </button>
          {hasSavedCoach ? (
            <button
              type="button"
              className="btn ghost"
              onClick={() => setRemoveCoachModalOpen(true)}
              disabled={savingCoach}
            >
              <Trash2 size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
              Удалить данные
            </button>
          ) : null}
        </div>
      </form>

      {coachSpecialization.trim() || parsedCoachYearsLive !== null || coachBio.trim() ? (
        <div className="ac-preview">
          <small>{visible ? "Так вас увидят игроки" : "Предпросмотр скрытой карточки"}</small>
          <CoachCard
            specialization={coachSpecialization.trim()}
            experienceYears={parsedCoachYearsLive}
            bio={coachBio.trim()}
          />
        </div>
      ) : (
        <p>Укажите специализацию и стаж, чтобы одноклубники видели ваш опыт в карточке игрока.</p>
      )}
      {/* Remove Coach Block Confirm Modal */}
      <ModalSheet
        className="games-sheet pf-sheet ac-sheet board-form"
        open={removeCoachModalOpen}
        onClose={() => {
          if (!savingCoach) setRemoveCoachModalOpen(false);
        }}
        title="Удалить блок тренера?"
      >
        <div className="stack">
          <p className="muted">
            Специализация, стаж и описание исчезнут из карточки. Роли в клубах сохранятся.
          </p>
          <div className="row wrap">
            <button type="button" className="btn danger" disabled={savingCoach} onClick={handleRemoveCoach}>
              {savingCoach ? "Удаление..." : "Удалить"}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={savingCoach}
              onClick={() => setRemoveCoachModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>
    </>
  );
}
