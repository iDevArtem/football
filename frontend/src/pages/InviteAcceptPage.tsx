// frontend/src/pages/InviteAcceptPage.tsx
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Check, LogIn, MapPin } from "lucide-react";
import { apiRequest } from "../api/client";
import { RoleBadge } from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { useAuth } from "../hooks/useAuth";
import type {
  AcceptInviteResponse,
  ClubInvitePreview,
  ClubRole,
} from "../types/domain";

export function InviteAcceptPage() {
  const { token } = useParams<{ token: string }>();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [preview, setPreview] = useState<ClubInvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setLoadError("Неверная ссылка приглашения");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    apiRequest<ClubInvitePreview>(`/clubs/invites/${encodeURIComponent(token)}`)
      .then((data) => {
        if (!cancelled) {
          setPreview(data);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setLoadError(
            err?.message || "Приглашение не найдено или больше недействительно"
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAccept = async () => {
    if (!token) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const res = await apiRequest<AcceptInviteResponse>(
        `/clubs/invites/${encodeURIComponent(token)}/accept`,
        { method: "POST" }
      );
      navigate(`/cabinet/clubs/${res.club_id}`, { replace: true });
    } catch (err: any) {
      setAcceptError(err?.message || "Не удалось принять приглашение");
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="centerstage">
        <section className="ticket panel stack">
          <span className="kicker">Приглашение в клуб</span>
          <p className="muted">Загружаем приглашение в клуб...</p>
        </section>
      </div>
    );
  }

  if (loadError || !preview) {
    return (
      <div className="centerstage">
        <section className="ticket panel stack">
          <span className="kicker">Приглашение в клуб</span>
          <h1>Приглашение недействительно</h1>
          <p className="muted">
            {loadError ||
              "Ссылка истекла, была отозвана или исчерпала лимит использований."}
          </p>
          <div className="ticketBottom">
            <Link to="/clubs" className="btn primary">
              Каталог клубов
            </Link>
          </div>
          <Link to="/" className="btn ghost">
            На главную
          </Link>
        </section>
      </div>
    );
  }

  const nextParam = encodeURIComponent(`/invite/${token}`);
  const roles: ClubRole[] =
    preview.default_roles.length > 0 ? preview.default_roles : ["player"];
  const metaParts = [
    preview.club_city?.trim() || null,
    preview.club_visibility === "private" ? "Закрытый" : "Публичный",
  ].filter(Boolean);

  return (
    <div className="centerstage">
      <section className="ticket panel stack">
        <span className="kicker">Приглашение в клуб</span>

        <ClubCrest
          clubId={preview.club_id}
          name={preview.club_name}
          logoUrl={preview.club_logo_url}
          size={110}
        />

        <h1>{preview.club_name}</h1>

        <div className="row tiny wrap" style={{ justifyContent: "center" }}>
          <MapPin
            size={16}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>{metaParts.join(" · ")}</span>
        </div>

        <div className="ticketBottom">
          <div>Предлагаемые роли</div>
          <div className="row wrap" style={{ justifyContent: "center" }}>
            {roles.map((role) => (
              <RoleBadge key={role} role={role} />
            ))}
          </div>

          {acceptError ? (
            <p className="red" role="alert">
              {acceptError}
            </p>
          ) : null}

          {user ? (
            <button
              type="button"
              className="btn primary"
              onClick={handleAccept}
              disabled={accepting}
            >
              <Check
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>
                {accepting ? "Вступаем в клуб..." : "Принять приглашение"}
              </span>
            </button>
          ) : (
            <>
              <Link to={`/login?next=${nextParam}`} className="btn primary">
                <LogIn
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Войти и продолжить</span>
              </Link>
              <Link to={`/register?next=${nextParam}`} className="btn secondary">
                Регистрация
              </Link>
            </>
          )}
        </div>

        <Link to="/clubs" className="btn ghost">
          Каталог клубов
        </Link>
      </section>
    </div>
  );
}
