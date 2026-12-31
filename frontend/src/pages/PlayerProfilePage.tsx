import { OwnCard } from "../components/football/PlayerCard";
import { fieldGame } from "../components/home/field";
import { formatHomeMatchWhen, getMatchVenue } from "../components/home/homeUtils";
import type { GameSummary } from "../types/domain";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useCallback, useEffect } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  Goal,
  ChevronDown,
  ChevronRight,
  Settings,
  Users,
  Dumbbell,
  MapPin,
  Shield,
  LockKeyhole,
  UserRoundX,
  Pencil,
  Wallet,
  UserRoundSearch,
  CalendarDays,
} from "lucide-react";
import { apiRequest, ApiError } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useCityFilter } from "../hooks/useCityFilter";
import { ProfileFrame, Identity } from "../components/football/ProfileFrame";
import { PlayerOverview, Positions } from "../components/football/PlayerOverview";
import { Achievements, Statistics } from "../components/football/FootballProfile";
import { Rating } from "../components/football/Rating";
import { availableTabs, currentTab, tabs, type ProfileTab } from "../components/football/profile";
import type { ClubSummary, PublicPlayerProfile, User } from "../types/domain";
import type { Football } from "../types/football";

export function PlayerProfilePage() {
  const { userId } = useParams();
  const { user } = useAuth();
  const id = userId || user.id;
  return <Profile key={user.id + ":" + id} id={id} own={id === user.id} />;
}
function Profile({ id, own }: { id: string; own: boolean }) {
  const { user } = useAuth();
  const { registerCities } = useCityFilter();
  const [params, setParams] = useSearchParams();
  const schedule = useGameData<GameSummary[]>(own ? "/games/my" : null, 60000);
  const next = own && fieldGame(schedule.data ?? [], user.id, Date.now());
  const when = next && formatHomeMatchWhen(next.start_at, next.duration_minutes);
  const path = own ? "/users/me/profile" : "/users/" + encodeURIComponent(id);
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        return { person: await apiRequest<User | PublicPlayerProfile>(path, { signal, cache: "no-store" }) };
      } catch (e) {
        if (e instanceof ApiError && [400, 403, 404].includes(e.status)) return { status: e.status };
        throw e;
      }
    },
    [path],
  );
  const info = useGameData<{ person?: User | PublicPlayerProfile; status?: number }>(path, 60000, load);
  const person = info.data?.person ?? (own ? user : null);
  const group = useGameData<ClubSummary[]>(own ? "/clubs/my" : null, 60000);
  const clubs = own
    ? (group.data ?? []).filter((c) => (c.my_status ?? c.status) === "active")
    : person && "shared_clubs" in person
      ? person.shared_clubs
      : [];
  const limited = person && "limited" in person && person.limited;
  const sport = useGameData<Football>(
    own ? "/football/me" : person && !limited ? "/football/" + encodeURIComponent(id) : null,
    60000,
  );
  const data = sport.data;
  const options = availableTabs(data, own);
  const tab = currentTab(params.get("tab"), options);
  useEffect(() => {
    if (own) registerCities([person?.city, ...(group.data || []).map((c) => c.city)]);
  }, [own, person?.city, group.data, registerCities]);
  function go(k: ProfileTab) {
    setParams(!own && k === "player" ? {} : { tab: k }, { replace: true });
  }
  const name =
    person?.display_name || [person?.first_name, person?.last_name].filter(Boolean).join(" ") || "Игрок";
  const settings = data?.settings;
  const shortcut = own ? (
    <Link className="games-history" aria-label="Настройки аккаунта" title="Настройки аккаунта" to="/cabinet/profile?tab=account">
      <Settings size={21} />
    </Link>
  ) : (
    <Link className="games-history" aria-label="Мой профиль" title="Мой профиль" to="/cabinet/profile">
      <Goal size={20} />
    </Link>
  );
  if (own && person && !params.has("tab")) {
    const selected = person.player_profile?.card_club;
    const club = selected === undefined ? clubs[0] : clubs.find(c=>c.id===selected);
    return <OwnCard person={person as User} data={data} club={club?.name} next={next || undefined}
      error={info.error || sport.error || schedule.error}
      retry={()=>Promise.all([info.refresh(), sport.refresh(), schedule.refresh()])}/>;
  }
  const locked = info.data?.status === 403;
  return (
    <ProfileFrame other={!own} shortcut={shortcut}>
      {!person ? (
        <section className="games-board pf-message">
          {info.loading ? (
            <LoadingState>Открываем профиль…</LoadingState>
          ) : (
            <>
              {locked ? <LockKeyhole size={42} /> : <UserRoundX size={42} />}
              <h1>{locked ? "Профиль закрыт" : info.error ? "Ошибка загрузки" : "Игрок не найден"}</h1>
              {info.error ? (
                <ErrorState retry={info.refresh}>{info.error}</ErrorState>
              ) : (
                <p>{locked ? "Карточка игрока сейчас недоступна для просмотра." : "Профиль игрока недоступен."}</p>
              )}
              {locked && (
                <Link className="games-action" to="/cabinet/clubs">
                  <Shield size={18} /> Мои клубы
                </Link>
              )}
              <Link className="games-secondary" to={locked ? "/clubs" : "/cabinet/community?tab=players"}>
                {locked ? "Каталог клубов" : "К игрокам"}
              </Link>
            </>
          )}
        </section>
      ) : (
        <div className="pf-layout">
          <Identity
            name={name}
            avatar={person.avatar_url}
            city={person.city}
            position={person.player_profile?.primary_position}
            club={clubs[0]?.name}
            actions={
              own && (
                <Link
                  className="pf-icon"
                  aria-label="Изменить профиль"
                  title="Изменить профиль"
                  to="/cabinet/profile/edit"
                >
                  <Pencil size={18} />
                </Link>
              )
            }
          >
            {data?.stats && (
              <button
                className="pf-counts pf-quick"
                onClick={() => go("rating")}
                aria-label="Открыть статистику"
              >
                <span>
                  <b>{data.stats.matches}</b>Мини-матчи
                </span>
                <span>
                  <b>{data.stats.goals ?? "—"}</b>Голы
                </span>
                <span>
                  <b>{data.stats.assists ?? "—"}</b>Ассисты
                </span>
              </button>
            )}
          </Identity>
          <section className="pf-panel" aria-label={own ? "Мой профиль" : "Профиль игрока"}>
            {options.length > 1 && (
              <nav aria-label="Разделы игрока" className="games-tabs">
                {options.map((k) => (
                  <button key={k} aria-pressed={k === tab} onClick={() => go(k)}>
                    {tabs[k]}
                  </button>
                ))}
              </nav>
            )}
            <div className="pf-scroll" key={tab} tabIndex={0}>
              {sport.error && (
                <ErrorState retry={sport.refresh}>{sport.error}</ErrorState>
              )}
              {sport.loading ? (
                <LoadingState>Загружаем результаты…</LoadingState>
              ) : (
                <>
                  {tab === "player" && (
                    <>
                      {own && (
                        <>
                          {schedule.error && <ErrorState retry={schedule.refresh}>{schedule.error}</ErrorState>}
                          {next && <Link className="pf-privacy" to={"/cabinet/games/" + next.id}>
                            <CalendarDays size={21} />
                            <span>{next.status === "game_started" ? "Идёт матч" : when.dayLabel + ", " + when.time}
                              <small>{next.title} · {getMatchVenue(next)}</small>
                            </span>
                            <ChevronRight size={17} />
                          </Link>}
                          <nav className="pf-links pf-personal" aria-label="Мои разделы">
                            <Link to="/cabinet/schedule"><CalendarDays />Моё расписание</Link>
                            <Link to="/cabinet/community?tab=new" state={{ fromCommunity: true }}><UserRoundSearch />Ищу игру</Link>
                          </nav>
                          <details className="pf-more">
                            <summary>Ещё <ChevronDown size={15} /></summary>
                            <nav className="pf-links pf-personal" aria-label="Другие разделы профиля">
                              <Link to="/cabinet/community?tab=mine"><Goal />Мои игры и поиск</Link>
                              <Link to="/cabinet/community?tab=contacts&view=friends"><Users />Друзья и подписки</Link>
                              <Link to="/cabinet/finance"><Wallet />Финансы</Link>
                              <Link to="/venues?list=mine&city="><MapPin />Площадки и брони</Link>
                              <Link to="/training?tab=mine"><Dumbbell />Записи и заказы</Link>
                              <Link to="/cabinet/community?tab=safety"><Shield />Блокировки и жалобы</Link>
                            </nav>
                          </details>
                        </>
                      )}
                      {limited ? (
                        <>
                          <Positions player={person.player_profile} limited />
                          <p>Игрок открыл для вас только имя и основную позицию.</p>
                        </>
                      ) : (
                        <PlayerOverview person={person} data={data} clubs={clubs} own={own} />
                      )}
                      {group.error && (
                        <ErrorState retry={group.refresh}>{group.error}</ErrorState>
                      )}
                    </>
                  )}
                  {tab === "rating" && <Statistics data={data} own={own} />}
                  {tab === "skills" && (
                    <Rating
                      own={own}
                      ratings={data.ratings}
                      self={(own ? settings : data.profile)?.self_scores}
                    />
                  )}
                  {tab === "awards" && <Achievements data={data} own={own} />}
                  {!own && options.length > 1 && <p>Показаны данные, доступные в общих клубах.</p>}
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </ProfileFrame>
  );
}
