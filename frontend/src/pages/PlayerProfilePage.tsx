import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Footprints,
  LockKeyhole,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  UserRound,
  UserX,
} from "lucide-react";
import { ApiError, apiRequest } from "../api/client";
import { CoachCard } from "../components/CoachCard";
import { PlayerShieldCard } from "../components/PlayerShieldCard";
import { TacticalPitchSvg } from "../components/TacticalPitchSvg";
import {
  FOOT_LABELS,
  POSITION_LABELS,
  PositionBadge,
  RoleBadge,
} from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { useAuth } from "../hooks/useAuth";
import type { PublicPlayerProfile } from "../types/domain";

export function PlayerProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [profile, setProfile] = useState<PublicPlayerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      setErrorStatus(404);
      setErrorMessage("Пользователь не указан");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorStatus(null);
    setErrorMessage(null);

    apiRequest<PublicPlayerProfile>(`/users/${encodeURIComponent(userId)}`)
      .then((data) => {
        if (!cancelled) {
          setProfile(data);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProfile(null);
        if (err instanceof ApiError) {
          setErrorStatus(err.status);
          setErrorMessage(err.message);
        } else {
          setErrorStatus(500);
          setErrorMessage("Не удалось загрузить профиль игрока");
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
  }, [userId, reloadNonce]);

  if (loading) {
    return (
      <div className="stack pl-page">
        <div className="row between wrap">
          <h1>Карточка игрока</h1>
        </div>
        <EmptyState
          icon={UserRound}
          title="Загрузка профиля..."
          description="Получаем данные игрока и общие клубы."
        />
      </div>
    );
  }

  if (errorStatus === 403) {
    return (
      <div className="panel pl-locked">
        <div className="pl-lockicon">
          <LockKeyhole
            size={48}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
        </div>
        <div className="kicker">Ошибка 403</div>
        <h1>Профиль закрыт</h1>
        <p className="muted">
          Профиль доступен только одноклубникам. У вас нет общих активных
          клубов.
        </p>
        <div className="row wrap">
          <Link to="/cabinet/clubs" className="btn primary">
            <Shield
              size={17}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            Мои клубы
          </Link>
          <Link to="/clubs" className="btn secondary">
            <Search
              size={17}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            Каталог клубов
          </Link>
        </div>
      </div>
    );
  }

  if (errorStatus === 404 || errorStatus === 400 || !profile) {
    const isNotFound =
      errorStatus === 404 || errorStatus === 400 || !errorMessage;
    return (
      <div className="stack pl-page">
        <div className="row between wrap">
          <h1>Карточка игрока</h1>
        </div>
        <EmptyState
          icon={isNotFound ? UserX : AlertCircle}
          title={isNotFound ? "Игрок не найден" : "Ошибка загрузки профиля"}
          description={
            isNotFound
              ? "Профиль пользователя не найден или недоступен."
              : errorMessage || "Попробуйте обновить страницу позже."
          }
          action={
            <div className="row wrap">
              <button
                type="button"
                className="btn secondary"
                onClick={() => navigate(-1)}
              >
                <ArrowLeft
                  size={17}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                Назад
              </button>
              {!isNotFound ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => setReloadNonce((n) => n + 1)}
                >
                  <RefreshCw
                    size={17}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  Повторить
                </button>
              ) : (
                <Link to="/cabinet" className="btn primary">
                  На главную
                </Link>
              )}
            </div>
          }
        />
      </div>
    );
  }

  const displayName =
    profile.display_name ||
    [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
    "Игрок";
  const isMe = Boolean(user && user.id === profile.id);
  const primaryPosition = profile.player_profile?.primary_position || null;
  const secondaryPositions = (
    profile.player_profile?.secondary_positions || []
  ).filter((pos) => pos !== primaryPosition);
  const foot = profile.player_profile?.preferred_foot || null;
  const coach = profile.coach_profile;
  const primaryClub = profile.shared_clubs[0] ?? null;

  return (
    <div className="stack pl-page">
      <div className="row between wrap">
        <h1>Карточка игрока</h1>
        {isMe ? (
          <Link to="/cabinet/profile" className="btn secondary">
            <Pencil
              size={17}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            Редактировать
          </Link>
        ) : (
          <button
            type="button"
            className="btn secondary"
            onClick={() => navigate(-1)}
          >
            <ArrowLeft
              size={17}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            Назад
          </button>
        )}
      </div>

      <div className="pl-layout">
        <div className="pl-left">
          <PlayerShieldCard
            name={displayName}
            avatarUrl={profile.avatar_url}
            primaryPosition={primaryPosition}
            secondaryPositions={secondaryPositions}
            preferredFoot={foot}
            city={profile.city}
            club={
              primaryClub
                ? {
                    id: primaryClub.id,
                    name: primaryClub.name,
                    logoUrl: primaryClub.logo_url,
                  }
                : null
            }
            roles={primaryClub?.roles}
          />
        </div>

        <section className="stack pl-overview">
          <div className="panel stack">
            <div className="row between wrap">
              <h2>На поле</h2>
            </div>

            <div className="pl-field-info">
              <TacticalPitchSvg
                primaryPosition={primaryPosition}
                secondaryPositions={secondaryPositions}
              />
              <dl>
                <dt>Основная позиция</dt>
                <dd>
                  {primaryPosition ? (
                    <>
                      <PositionBadge code={primaryPosition} />{" "}
                      <span>{POSITION_LABELS[primaryPosition]}</span>
                    </>
                  ) : (
                    "Не указана"
                  )}
                </dd>
                <dt>Другие позиции</dt>
                <dd>
                  {secondaryPositions.length > 0
                    ? secondaryPositions.map((pos) => (
                        <PositionBadge key={pos} code={pos} />
                      ))
                    : "Не указаны"}
                </dd>
                <dt>Рабочая нога</dt>
                <dd>
                  <Footprints
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />{" "}
                  {foot ? FOOT_LABELS[foot] || foot : "Не указана"}
                </dd>
              </dl>
            </div>

            <div className="pl-bio">
              <h3>О себе</h3>
              <p className="pl-text">
                {profile.bio?.trim() || "Пока нет описания."}
              </p>
            </div>
          </div>

          <CoachCard
            specialization={coach?.specialization}
            experienceYears={coach?.experience_years}
            bio={coach?.bio}
          />

          <div className="panel stack">
            <h2>Общие клубы</h2>
            {profile.shared_clubs.length > 0 ? (
              profile.shared_clubs.map((club) => (
                <Link
                  key={club.id}
                  to={`/cabinet/clubs/${club.id}`}
                  className="pl-club"
                >
                  <ClubCrest
                    clubId={club.id}
                    name={club.name}
                    logoUrl={club.logo_url}
                    size={45}
                  />
                  <span>
                    <b>{club.name}</b>
                    <span>{club.city?.trim() || "Город не указан"}</span>
                  </span>
                  <span className="row wrap pl-clubroles">
                    {(club.roles || []).map((role) => (
                      <RoleBadge key={role} role={role} />
                    ))}
                  </span>
                </Link>
              ))
            ) : (
              <p className="muted">Нет общих активных клубов.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
