// frontend/src/pages/PublicClubDetailPage.tsx
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { LogIn, MapPin, MapPinned, Shield, UserPlus } from "lucide-react";
import { apiRequest } from "../api/client";
import { Badge } from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { useToast } from "../components/ui/ToastContext";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail } from "../types/domain";

export function PublicClubDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const [club, setClub] = useState<ClubDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) {
      setLoading(false);
      setError("Клуб не указан");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<ClubDetail>(`/clubs/${encodeURIComponent(slug)}`)
      .then((data) => {
        if (!cancelled) {
          setClub(data);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || "Клуб не найден");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, user?.id]);

  const handleJoinRequest = async () => {
    if (!club) return;
    setSubmitting(true);
    setActionError(null);
    try {
      await apiRequest(`/clubs/${club.id}/join-request`, { method: "POST" });
      hapticNotification("success");
      setClub((prev) => (prev ? { ...prev, my_status: "pending" } : prev));
      toast("Заявка отправлена");
    } catch (err: any) {
      hapticNotification("error");
      setActionError(err?.message || "Не удалось подать заявку");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="centerstage">
        <section className="ticket panel stack">
          <span className="kicker">Футбольный клуб</span>
          <p className="muted">Загружаем информацию о клубе...</p>
        </section>
      </div>
    );
  }

  if (error || !club) {
    return (
      <div className="centerstage">
        <section className="ticket panel stack">
          <span className="kicker">Футбольный клуб</span>
          <h1>Клуб не найден</h1>
          <p className="muted">
            {error || "Клуб скрыт или больше не существует."}
          </p>
          <div className="ticketBottom">
            <Link to="/clubs" className="btn primary">
              Каталог клубов
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const nextLoginUrl = encodeURIComponent(`/clubs/${club.slug || club.id}`);
  const metaParts = [
    club.city?.trim() || null,
    club.visibility === "private" ? "Закрытый" : "Публичный",
    typeof club.members_count === "number"
      ? `${club.members_count} чел.`
      : null,
  ].filter(Boolean);

  const locationText =
    club.default_location?.title && club.default_location?.address
      ? `${club.default_location.title} · ${club.default_location.address}`
      : club.default_location?.title ||
        club.default_location?.address ||
        "Поле не указано";

  return (
    <div className="centerstage">
      <section className="ticket panel stack">
        <span className="kicker">Футбольный клуб</span>

        <ClubCrest
          clubId={club.id}
          name={club.name}
          logoUrl={club.logo_url}
          size={110}
        />

        <h1>{club.name}</h1>

        <div className="row tiny wrap" style={{ justifyContent: "center" }}>
          <MapPin
            size={16}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>{metaParts.join(" · ")}</span>
        </div>

        <p style={{ whiteSpace: "pre-line" }}>
          {club.description || "Описание клуба пока не заполнено."}
        </p>

        <div className="ticketBottom">
          <div className="row tiny">
            <MapPinned
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>{locationText}</span>
          </div>

          {actionError ? (
            <p className="red" role="alert">
              {actionError}
            </p>
          ) : null}

          {!user ? (
            <Link to={`/login?next=${nextLoginUrl}`} className="btn primary">
              <LogIn
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Войти и продолжить</span>
            </Link>
          ) : club.my_status === "active" ? (
            <Link to={`/cabinet/clubs/${club.id}`} className="btn primary">
              <Shield
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Перейти в клуб</span>
            </Link>
          ) : club.my_status === "pending" ? (
            <Badge color="gold">Заявка на рассмотрении</Badge>
          ) : club.my_status === "banned" ? (
            <Badge color="red">Доступ ограничен</Badge>
          ) : club.visibility === "private" ? (
            <Badge color="gray">Вход по приглашению</Badge>
          ) : (
            <button
              type="button"
              className="btn primary"
              onClick={handleJoinRequest}
              disabled={submitting}
            >
              <UserPlus
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{submitting ? "Отправляем заявку..." : "Подать заявку"}</span>
            </button>
          )}
        </div>

        <Link to="/clubs" className="btn ghost">
          Каталог клубов
        </Link>
      </section>
    </div>
  );
}
