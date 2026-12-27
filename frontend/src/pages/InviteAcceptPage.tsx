import { LoadingState } from "../components/ui/Feedback";
// frontend/src/pages/InviteAcceptPage.tsx
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Check, LogIn, MapPin } from "lucide-react";
import { workspacePath } from "../components/clubs/clubs";
import { ClubFrame } from "../components/clubs/ClubFrame";
import { apiRequest } from "../api/client";
import { RoleBadge } from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { useAuth } from "../hooks/useAuth";
import type { AcceptInviteResponse, ClubInvitePreview, ClubRole } from "../types/domain";

export default function InviteAcceptPage() {
  const { token } = useParams<{ token: string }>();
  return (
    <ClubFrame>
      <section className="club-ticket">
        <Invitation key={token} token={token} />
      </section>
    </ClubFrame>
  );
}

function Invitation({ token }: { token: string }) {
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
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Приглашение не найдено или больше недействительно",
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
        { method: "POST" },
      );
      navigate(workspacePath(res.club_id), { replace: true });
    } catch (err: unknown) {
      setAcceptError(err instanceof Error ? err.message : "Не удалось принять приглашение");
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) return <LoadingState>Загружаем приглашение…</LoadingState>;
  if (!preview || loadError) {
    return (
      <>
        <h1>Приглашение недоступно</h1>
        <p role="alert">{loadError || "Проверьте ссылку или попросите новую у организатора."}</p>
        <Link to="/clubs" className="games-action">
          Каталог клубов
        </Link>
        <Link to="/" className="games-text">
          На поле
        </Link>
      </>
    );
  }

  const nextParam = encodeURIComponent(`/invite/${token}`);
  const roles: ClubRole[] = preview.default_roles.length > 0 ? preview.default_roles : ["player"];
  const metaParts = [
    preview.club_city?.trim() || null,
    preview.club_visibility === "private" ? "Закрытый" : "Публичный",
  ].filter(Boolean);

  return (
    <>
      <span className="games-meta">Приглашение в клуб</span>

      <ClubCrest
        clubId={preview.club_id}
        name={preview.club_name}
        logoUrl={preview.club_logo_url}
        size={110}
      />

      <h1>{preview.club_name}</h1>

      <div className="row tiny wrap" style={{ justifyContent: "center" }}>
        <MapPin size={16} strokeWidth={1.85} className="i" aria-hidden="true" />
        <span>{metaParts.join(" · ")}</span>
      </div>

      <div className="cl-stack">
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
          <button type="button" className="games-action" onClick={handleAccept} disabled={accepting}>
            <Check size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>{accepting ? "Вступаем в клуб..." : "Принять приглашение"}</span>
          </button>
        ) : (
          <>
            <Link to={`/login?next=${nextParam}`} className="games-action">
              <LogIn size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>Войти и продолжить</span>
            </Link>
            <Link to={`/register?next=${nextParam}`} className="games-secondary">
              Регистрация
            </Link>
          </>
        )}
      </div>

      <Link to="/clubs" className="games-text">
        Каталог клубов
      </Link>
    </>
  );
}
