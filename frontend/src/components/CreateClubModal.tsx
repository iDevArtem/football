// frontend/src/components/CreateClubModal.tsx
import { useEffect, useId, useState, type FormEvent } from "react";
import { Mail, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError, apiRequest } from "../api/client";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail, ClubVisibility } from "../types/domain";
import { formatAuthError } from "../utils/authErrors";
import { ModalSheet } from "./ui/ModalSheet";
import { useToast } from "./ui/ToastContext";

export interface CreateClubModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (club: ClubDetail) => void | Promise<void>;
}

export function CreateClubModal({
  isOpen,
  onClose,
  onCreated,
}: CreateClubModalProps) {
  const { limits } = useAppConfig();
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const idPrefix = useId();
  const nameId = `${idPrefix}-name`;
  const slugId = `${idPrefix}-slug`;
  const cityId = `${idPrefix}-city`;
  const accessId = `${idPrefix}-access`;
  const descId = `${idPrefix}-desc`;

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [city, setCity] = useState("");
  const [visibility, setVisibility] = useState<ClubVisibility>("public");
  const [description, setDescription] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendOk, setResendOk] = useState(false);

  const needsVerification = Boolean(user && !user.is_verified);
  const hasUnverifiedEmail = Boolean(user?.email && !user.email_verified);

  useEffect(() => {
    if (!isOpen) return;
    setName("");
    setSlug("");
    setCity(user?.city || "");
    setVisibility("public");
    setDescription("");
    setError(null);
    setResendOk(false);
  }, [isOpen, user?.city]);

  const handleResend = async () => {
    setResending(true);
    setError(null);
    setResendOk(false);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      hapticNotification("success");
      setResendOk(true);
      toast("Письмо со ссылкой отправлено! Проверьте почту.");
    } catch (err: unknown) {
      hapticNotification("error");
      if (err instanceof ApiError && err.status === 429) {
        const secondsMatch = err.message.match(/(\d+)/);
        setError(
          secondsMatch
            ? `Подождите ${secondsMatch[1]} сек. перед повторной отправкой`
            : "Слишком частые запросы. Подождите немного и попробуйте снова."
        );
      } else {
        setError(
          err instanceof Error && err.message
            ? err.message
            : "Не удалось отправить письмо"
        );
      }
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (needsVerification) return;

    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Введите название клуба");
      return;
    }

    setLoading(true);
    try {
      const created = await apiRequest<ClubDetail>("/clubs", {
        method: "POST",
        body: JSON.stringify({
          name: trimmedName,
          slug: slug.trim() || null,
          city: city.trim() || null,
          description: description.trim() || null,
          visibility,
        }),
      });
      hapticNotification("success");
      toast("Клуб создан");
      await onCreated(created);
      onClose();
    } catch (err: unknown) {
      hapticNotification("error");
      setError(formatAuthError(err, "Не удалось создать клуб"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalSheet
      className="games-sheet club-sheet"
      open={isOpen}
      onClose={() => {
        if (!loading && !resending) onClose();
      }}
      title={
        needsVerification
          ? hasUnverifiedEmail
            ? "Подтвердите почту"
            : "Подтвердите профиль"
          : "Создать клуб"
      }
    >
      {needsVerification && hasUnverifiedEmail ? (
        <div className="cl-stack">
          <p className="muted">
            После подтверждения почты ({user?.email}) вы сможете создать свой
            клуб. Вы также можете привязать Telegram или Google в{" "}
            <Link
              to="/cabinet/profile?tab=account"
              onClick={onClose}
              style={{ color: "var(--lime)", textDecoration: "underline" }}
            >
              профиле
            </Link>
            .
          </p>

          {error ? (
            <p className="red" role="alert">
              {error}
            </p>
          ) : null}

          {resendOk ? (
            <p className="green" role="status">
              Письмо для подтверждения отправлено на {user?.email}.
            </p>
          ) : null}

          <div className="cl-actions">
            <button
              type="button"
              className="btn primary"
              disabled={resending}
              onClick={handleResend}
            >
              <Mail size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>
                {resending ? "Отправляем..." : "Отправить письмо повторно"}
              </span>
            </button>
            <Link to="/verify-email" onClick={onClose} className="btn secondary">
              Подтвердить почту
            </Link>
            <button type="button" className="btn ghost" onClick={onClose}>
              Отмена
            </button>
          </div>
        </div>
      ) : needsVerification ? (
        <div className="cl-stack">
          <p className="muted">
            Чтобы создать клуб, привяжите Telegram или подтвердите email в
            профиле.
          </p>
          <div className="cl-actions">
            <Link
              to="/cabinet/profile?tab=account"
              onClick={onClose}
              className="btn primary"
            >
              Открыть профиль
            </Link>
            <button type="button" className="btn ghost" onClick={onClose}>
              Отмена
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit}>
          {error ? (
            <p className="red" role="alert">
              {error}
            </p>
          ) : null}

          <label className="cl-field" htmlFor={nameId}>
            <span>Название клуба</span>
            <input
              id={nameId}
              name="name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={limits?.max_club_name_length}
              placeholder="Например, ФК Север"
              required
              disabled={loading}
            />
          </label>

          <div className="cl-grid">
            <label className="cl-field" htmlFor={slugId}>
              <span>Короткий адрес</span>
              <input
                id={slugId}
                name="slug"
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                title="Строчные латинские буквы, цифры и дефисы"
                placeholder="fc-north"
                maxLength={limits?.max_slug_length}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                disabled={loading}
              />
            </label>

            <label className="cl-field" htmlFor={cityId}>
              <span>Город</span>
              <input
                id={cityId}
                name="city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={limits?.max_city_length}
                placeholder="Киев"
                disabled={loading}
              />
            </label>
          </div>

          <label className="cl-field" htmlFor={accessId}>
            <span>Доступ</span>
            <select
              id={accessId}
              name="visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as ClubVisibility)}
              disabled={loading}
            >
              <option value="public">Публичный · по заявке</option>
              <option value="private">Закрытый · по приглашению</option>
            </select>
          </label>

          <label className="cl-field" htmlFor={descId}>
            <span>Описание</span>
            <textarea
              id={descId}
              name="description"
              rows={3}
              maxLength={limits?.max_description_length}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Формат тренировок, уровень игроков, район..."
              disabled={loading}
            />
          </label>

          <div className="cl-actions">
            <button type="submit" className="btn primary" disabled={loading}>
              <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>{loading ? "Создаём..." : "Создать клуб"}</span>
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={loading}
              onClick={onClose}
            >
              Отмена
            </button>
          </div>
        </form>
      )}
    </ModalSheet>
  );
}
