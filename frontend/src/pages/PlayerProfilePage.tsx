import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  Crown,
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
  RoleBadge,
} from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { useAuth } from "../hooks/useAuth";
import type { PublicPlayerProfile } from "../types/domain";

const FootballProfile = lazy(() => import("../components/football/FootballProfile"));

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
    <div className="stack pl-page pl-arena">
      <div className="pl-arena-grid">
        <div className="pl-arena-left">
          <section className="pl-hero-stage" aria-label="Карточка игрока">
            <div className="pl-arena-topbar">
              <button
                type="button"
                className="pl-arena-back"
                aria-label="Назад"
                onClick={() => navigate(-1)}
              >
                <ArrowLeft size={18} strokeWidth={2.2} aria-hidden="true" />
              </button>
              <h1 className="pl-arena-title">
                <span className="pl-slashes">//</span>
                <span>ПРОФИЛЬ</span>
                <em>ИГРОКА</em>
              </h1>
              <span aria-hidden="true" />
            </div>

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
          </section>

          {isMe ? (
            <div className="pl-arena-actions" style={{ gridTemplateColumns: "1fr" }}>
              <Link to="/cabinet/profile/edit" className="pl-skew-btn is-gold">
                <span>
                  <Pencil size={15} strokeWidth={2.2} aria-hidden="true" />
                  <span>РЕДАКТИРОВАТЬ</span>
                </span>
              </Link>
            </div>
          ) : null}
        </div>

        <div className="pl-arena-right">
          <section className="pl-pitch-block" aria-label="На поле">
            <div className="pl-sec-div">
              <span className="pl-slashes">//</span>
              <h2>НА ПОЛЕ</h2>
              <i aria-hidden="true" />
            </div>

            <div className="pl-pitch-row">
              <TacticalPitchSvg
                primaryPosition={primaryPosition}
                secondaryPositions={secondaryPositions}
              />
              <dl className="pl-stats-dl">
                <div className="pl-stat-item">
                  <dt>Основная позиция</dt>
                  <dd>
                    {primaryPosition ? (
                      <>
                        <span className="pl-pos-chip is-primary">
                          <span>{primaryPosition}</span>
                        </span>
                        <span>{POSITION_LABELS[primaryPosition]}</span>
                      </>
                    ) : (
                      <span className="muted">Не указана</span>
                    )}
                  </dd>
                </div>

                <div className="pl-stat-item">
                  <dt>Другие позиции</dt>
                  <dd>
                    {secondaryPositions.length > 0 ? (
                      secondaryPositions.map((pos) => (
                        <span key={pos} className="row" style={{ gap: 6 }}>
                          <span className="pl-pos-chip is-secondary">
                            <span>{pos}</span>
                          </span>
                          {secondaryPositions.length === 1 ? (
                            <span>{POSITION_LABELS[pos]}</span>
                          ) : null}
                        </span>
                      ))
                    ) : (
                      <span className="muted">Не указаны</span>
                    )}
                  </dd>
                </div>

                <div className="pl-stat-item">
                  <dt>Рабочая нога</dt>
                  <dd>
                    <Footprints
                      size={16}
                      strokeWidth={2}
                      className="i"
                      aria-hidden="true"
                    />
                    <span>
                      {foot ? FOOT_LABELS[foot] || foot : "Не указана"}
                    </span>
                  </dd>
                </div>
              </dl>
            </div>

            <div className="pl-bio-line">
              <span className="pl-bio-key">О себе</span>
              <span className="pl-bio-sep" aria-hidden="true">
                |
              </span>
              <span className="pl-bio-val">
                {profile.bio?.trim() || "Пока нет описания."}
              </span>
            </div>
          </section>

          <Suspense fallback={null}>
            <FootballProfile key={profile.id} userId={profile.id} />
          </Suspense>

          <CoachCard
            specialization={coach?.specialization}
            experienceYears={coach?.experience_years}
            bio={coach?.bio}
          />

          <section className="pl-clubs-list" aria-label="Общие клубы">
            <div className="pl-sec-div">
              <span className="pl-slashes">//</span>
              <h2>ОБЩИЕ КЛУБЫ</h2>
              <i aria-hidden="true" />
            </div>

            {profile.shared_clubs.length > 0 ? (
              profile.shared_clubs.map((club) => (
                <Link
                  key={club.id}
                  to={`/cabinet/clubs/${club.id}`}
                  className="pl-club-card"
                >
                  <ClubCrest
                    clubId={club.id}
                    name={club.name}
                    logoUrl={club.logo_url}
                    size={40}
                  />
                  <span className="pl-club-meta">
                    <b>{club.name}</b>
                    <span>{club.city?.trim() || "Город не указан"}</span>
                  </span>
                  <span className="pl-club-right">
                    {(club.roles || []).map((role) =>
                      role === "owner" ? (
                        <span key={role} className="pl-role-pill is-owner">
                          <Crown size={11} strokeWidth={2.2} aria-hidden="true" />
                          <span>Владелец</span>
                        </span>
                      ) : role === "player" ? (
                        <span key={role} className="pl-role-pill is-player">
                          <span>Игрок</span>
                        </span>
                      ) : (
                        <RoleBadge key={role} role={role} />
                      )
                    )}
                    <ChevronRight
                      size={18}
                      strokeWidth={2.2}
                      className="pl-club-chevron"
                      aria-hidden="true"
                    />
                  </span>
                </Link>
              ))
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Нет общих активных клубов.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
