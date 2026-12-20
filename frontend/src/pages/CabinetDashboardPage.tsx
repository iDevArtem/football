import { useGameData } from "../hooks/useGameData";
// frontend/src/pages/CabinetDashboardPage.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Calendar,
  Check,
  Crosshair,
  Search,
  Send,
  Shield,
  X,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { GameHeroBanner } from "../components/GameHeroBanner";
import { MatchCard } from "../components/MatchCard";
import {
  Badge,
  FOOT_LABELS,
  POSITION_LABELS,
  RoleBadge,
} from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import { isStandalonePwa, openTelegramLink } from "../utils/pwa";
import type {
  ClubRole,
  ClubSummary,
  GameSummary,
  PositionCode,
  PreferredFoot,
} from "../types/domain";
import { parseUtcDate } from "../utils/dates";

const ALL_POSITIONS: PositionCode[] = ["GK", "DEF", "MID", "FWD"];
const ROLE_PRIORITY: ClubRole[] = ["owner", "manager", "coach", "player"];

const PHASE_WEIGHT_ORDER = new Set([
  "registration_open",
  "friends_allowed",
  "full",
  "registration_closed",
  "game_started",
]);

function readDismissedFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeDismissedFlag(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // ignore storage errors in restricted webviews
  }
}

function getPrimaryClubRole(roles?: ClubRole[]): ClubRole {
  if (!roles || roles.length === 0) return "player";
  for (const role of ROLE_PRIORITY) {
    if (roles.includes(role)) return role;
  }
  return roles[0];
}

export function CabinetDashboardPage() {
  const { user, refreshUser } = useAuth();
  const { bot_username, limits } = useAppConfig();
  const { hapticNotification, isTma } = useTelegram();
  const { toast } = useToast();
  const navigate = useNavigate();

  const gameFeed = useGameData<GameSummary[]>(user ? "/games/my" : null);
  const games = useMemo(() => [...(gameFeed.data ?? [])].sort((a, b) => {
    const aPhase = PHASE_WEIGHT_ORDER.has(a.status) ? 0 : 1;
    const bPhase = PHASE_WEIGHT_ORDER.has(b.status) ? 0 : 1;
    if (aPhase !== bPhase) return aPhase - bPhase;
    return (parseUtcDate(a.start_at)?.getTime() ?? 0) - (parseUtcDate(b.start_at)?.getTime() ?? 0);
  }), [gameFeed.data]);
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [clubsLoading, setLoading] = useState(true);
  const loading = clubsLoading || gameFeed.loading;
  const [clubsError, setError] = useState<string | null>(null);
  const error = clubsError || gameFeed.error;

  const dismissKey = user ? `dismiss_onboard_quest_${user.id}` : "";
  const [dismissedQuest, setDismissedQuest] = useState(() =>
    dismissKey ? readDismissedFlag(dismissKey) : false
  );

  // Quick position modal state
  const [positionModalOpen, setPositionModalOpen] = useState(false);
  const [primaryPosition, setPrimaryPosition] = useState<PositionCode | "">(
    user?.player_profile?.primary_position || ""
  );
  const [secondaryPositions, setSecondaryPositions] = useState<PositionCode[]>(
    user?.player_profile?.secondary_positions || []
  );
  const [preferredFoot, setPreferredFoot] = useState<PreferredFoot | "">(
    user?.player_profile?.preferred_foot || ""
  );
  const [savingPosition, setSavingPosition] = useState(false);
  const [positionError, setPositionError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const questDismissed = readDismissedFlag(`dismiss_onboard_quest_${user.id}`);
    const legacyBothDismissed =
      readDismissedFlag(`dismiss_onboard_position_${user.id}`) &&
      readDismissedFlag(`dismiss_onboard_bot_${user.id}`);
    setDismissedQuest(questDismissed || legacyBothDismissed);
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<ClubSummary[]>("/clubs/my")
      .then((clubsData) => {
        if (cancelled) return;
        setClubs(Array.isArray(clubsData) ? clubsData : []);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || "Не удалось загрузить данные кабинета");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const openPositionModal = () => {
    const currentPrimary = user?.player_profile?.primary_position || "";
    setPrimaryPosition(currentPrimary);
    setSecondaryPositions(
      (user?.player_profile?.secondary_positions || []).filter(
        (p) => p !== currentPrimary
      )
    );
    setPreferredFoot(user?.player_profile?.preferred_foot || "");
    setPositionError(null);
    setPositionModalOpen(true);
  };

  const handleSavePosition = async (e: FormEvent) => {
    e.preventDefault();
    if (!primaryPosition) {
      setPositionError("Выберите основную позицию");
      return;
    }

    setSavingPosition(true);
    setPositionError(null);
    try {
      await apiRequest("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          player_profile: {
            primary_position: primaryPosition,
            secondary_positions: secondaryPositions
              .filter((p) => p !== primaryPosition),
            preferred_foot: preferredFoot || null,
          },
        }),
      });
      await refreshUser();
      hapticNotification("success");
      toast("Амплуа сохранено");
      setPositionModalOpen(false);
    } catch (err: any) {
      hapticNotification("error");
      setPositionError(err?.message || "Не удалось сохранить амплуа");
    } finally {
      setSavingPosition(false);
    }
  };

  const handleDismissQuest = () => {
    setDismissedQuest(true);
    if (dismissKey) {
      writeDismissedFlag(dismissKey);
    }
  };

  const toggleExpand = (gameId: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [gameId]: !prev[gameId],
    }));
  };

  const firstName = (user?.first_name || user?.display_name || "Игрок")
    .trim()
    .split(/\s+/)[0];

  const hasPosition = Boolean(user?.player_profile?.primary_position);
  const hasBot = Boolean(user?.bot_started);
  const completedCount = Number(hasPosition) + Number(hasBot);
  const showQuest = Boolean(
    user && (!hasPosition || !hasBot) && !dismissedQuest
  );

  const cleanBotUsername = (bot_username || "mini_football_robot")
    .trim()
    .replace(/^@+/, "");

  const primaryGame = games[0] ?? null;
  const upcomingRest = games.slice(1, 6);

  return (
    <>
      <div className="row between wrap">
        <SectionHeading as="h1">Привет, {firstName}!</SectionHeading>
        <Link to="/clubs" className="btn secondary">
          <Search
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Каталог клубов</span>
        </Link>
      </div>

      {showQuest ? (
        <section className="onboard">
          <div className="row between">
            <span className="kicker">
              Стартовые задания · {completedCount}/2
            </span>
            <button
              type="button"
              className="ib"
              aria-label="Скрыть задания"
              title="Скрыть задания"
              onClick={handleDismissQuest}
            >
              <X size={20} strokeWidth={1.85} className="i" aria-hidden="true" />
            </button>
          </div>

          {!hasPosition ? (
            <div className="row between wrap">
              <b>Укажите игровое амплуа</b>
              <button
                type="button"
                className="btn secondary"
                onClick={openPositionModal}
              >
                <Crosshair
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Выбрать позицию</span>
              </button>
            </div>
          ) : null}

          {!hasBot ? (
            <div className="row between wrap">
              <span>Получайте карточки игр в Telegram</span>
              {user?.providers?.telegram ? (
                <a
                  href={`https://t.me/${cleanBotUsername}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn secondary"
                  onClick={(e) => {
                    if (isStandalonePwa() || isTma) {
                      e.preventDefault();
                      openTelegramLink(`https://t.me/${cleanBotUsername}`);
                    }
                  }}
                >
                  <Send
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Подключить бота</span>
                </a>
              ) : (
                <Link to="/cabinet/profile" className="btn secondary">
                  <Send
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Подключить бота</span>
                </Link>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {error ? (
        <div className="panel stack" role="alert">
          <p className="red">{error}</p>
        </div>
      ) : loading ? (
        <div className="panel quiet">Загружаем матчи и клубы...</div>
      ) : (
        <>
          {!primaryGame ? (
            <EmptyState
              icon={Calendar}
              title="Нет ближайших игр"
              description="Найдите матч в афише или создайте свою первую игру."
              action={
                <Link to="/" className="btn primary">
                  Перейти к афише
                </Link>
              }
            />
          ) : (
            <section className="stack">
              <SectionHeading>Следующий матч</SectionHeading>
              <GameHeroBanner
                game={primaryGame}
                hubCta
                onOpenGame={() => navigate(`/cabinet/games/${primaryGame.id}`)}
              />
            </section>
          )}

          {upcomingRest.length > 0 ? (
            <section className="stack">
              <div className="row between">
                <SectionHeading>Ближайшие игры</SectionHeading>
                <Link to="/cabinet/games" className="btn ghost">
                  Все игры
                </Link>
              </div>
              <div className="grid2">
                {upcomingRest.map((game) => (
                  <MatchCard
                    key={game.id}
                    game={game}
                    currentUserId={user?.id ?? null}
                    expanded={Boolean(expandedIds[game.id])}
                    onToggleExpand={() => toggleExpand(game.id)}
                    onOpen={() => navigate(`/cabinet/games/${game.id}`)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          <section className="stack">
            <div className="row between">
              <SectionHeading>Мои клубы</SectionHeading>
              <Link to="/cabinet/clubs" className="btn ghost">
                Все клубы
              </Link>
            </div>

            {clubs.length === 0 ? (
              <EmptyState
                icon={Shield}
                title="Пока нет клубов"
                description="Вступите в команду или создайте собственную."
                action={
                  <Link to="/clubs" className="btn primary">
                    Найти клуб
                  </Link>
                }
              />
            ) : (
              <div className="grid2">
                {clubs.map((club) => {
                  const isPending = club.my_status === "pending";
                  const targetUrl = isPending
                    ? `/clubs/${club.slug || club.id}`
                    : `/cabinet/clubs/${club.id}`;

                  return (
                    <Link key={club.id} to={targetUrl} className="row panel">
                      <ClubCrest
                        clubId={club.id}
                        name={club.name}
                        logoUrl={club.logo_url}
                        size={48}
                      />
                      <span>{club.name}</span>
                      <span className="right">
                        {isPending ? (
                          <Badge color="gold">Заявка</Badge>
                        ) : (
                          <RoleBadge role={getPrimaryClubRole(club.my_roles)} />
                        )}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <ModalSheet
        open={positionModalOpen}
        onClose={() => {
          if (!savingPosition) setPositionModalOpen(false);
        }}
        title="Игровое амплуа"
      >
        {positionError ? (
          <p className="red" role="alert">
            {positionError}
          </p>
        ) : null}

        <form onSubmit={handleSavePosition}>
          <label className="field">
            Основная позиция
            <select
              name="primary_position"
              value={primaryPosition}
              onChange={(e) => {
                const nextPos = e.target.value as PositionCode | "";
                setPrimaryPosition(nextPos);
                if (nextPos) {
                  setSecondaryPositions((prev) =>
                    prev.filter((item) => item !== nextPos)
                  );
                }
              }}
              required
            >
              <option value="">Выберите позицию</option>
              {ALL_POSITIONS.map((code) => (
                <option key={code} value={code}>
                  {code} · {POSITION_LABELS[code]}
                </option>
              ))}
            </select>
          </label>

          <div>
            <div>Дополнительные позиции</div>
            <div className="pl-selectors">
              {ALL_POSITIONS.map((pos) => {
                const isPrimary = primaryPosition === pos;
                const checked = !isPrimary && secondaryPositions.includes(pos);
                return (
                  <label key={pos}>
                    <input
                      type="checkbox"
                      name="secondary_positions"
                      value={pos}
                      checked={checked}
                      disabled={isPrimary || (!checked && (!limits || secondaryPositions.length >= limits.max_secondary_positions))}
                      onChange={() => {
                        if (isPrimary) return;
                        setSecondaryPositions((prev) => {
                          if (prev.includes(pos)) {
                            return prev.filter((item) => item !== pos);
                          }
                          if (!limits || prev.length >= limits.max_secondary_positions) return prev;
                          return [...prev, pos];
                        });
                      }}
                    />
                    <span>{pos}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <label className="field">
            Рабочая нога
            <select
              name="preferred_foot"
              value={preferredFoot}
              onChange={(e) =>
                setPreferredFoot(e.target.value as PreferredFoot | "")
              }
            >
              <option value="">Не указана</option>
              {(Object.keys(FOOT_LABELS) as PreferredFoot[]).map((foot) => (
                <option key={foot} value={foot}>
                  {FOOT_LABELS[foot]}
                </option>
              ))}
            </select>
          </label>

          <div className="row wrap">
            <button
              type="submit"
              className="btn primary"
              disabled={savingPosition}
            >
              <Check
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{savingPosition ? "Сохраняем..." : "Сохранить"}</span>
            </button>

            <button
              type="button"
              className="btn ghost"
              disabled={savingPosition}
              onClick={() => setPositionModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalSheet>
    </>
  );
}
