import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useCallback, useState, useEffect } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  Goal,
  ChevronRight,
  Settings,
  SlidersHorizontal,
  Shield,
  LockKeyhole,
  UserRoundX,
  Pencil,
  GraduationCap,
  Wallet,
  Megaphone,
  CalendarDays,
  Bell,
  KeyRound,
  Landmark,
} from "lucide-react";
import { apiRequest, ApiError } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useCityFilter } from "../hooks/useCityFilter";
import { ModalSheet } from "../components/ui/ModalSheet";
import { ProfileFrame, Identity } from "../components/football/ProfileFrame";
import { PlayerOverview } from "../components/football/PlayerOverview";
import { Achievements, Statistics } from "../components/football/FootballProfile";
import { Rating } from "../components/football/Rating";
import { FootballSettings } from "../components/football/Settings";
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
  const [panel, setPanel] = useState<"menu" | "settings">();
  const close = () => setPanel(undefined);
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
  const sport = useGameData<Football>(
    own ? "/football/me" : person ? "/football/" + encodeURIComponent(id) : null,
    60000,
  );
  const data = sport.data;
  const options = availableTabs(data, own);
  const tab = currentTab(params.get("tab"), options);
  useEffect(() => {
    if (own) registerCities([person?.city, ...(group.data || []).map((c) => c.city)]);
  }, [own, person?.city, group.data, registerCities]);
  function go(k: ProfileTab) {
    setParams(k === "player" ? {} : { tab: k }, { replace: true });
  }
  const name =
    person?.display_name || [person?.first_name, person?.last_name].filter(Boolean).join(" ") || "Игрок";
  const settings = data?.settings;
  const visible = Object.values(settings?.visibility ?? {}).filter((ids) => ids.length).length;
  const shortcut = own ? (
    <button
      className="games-history"
      aria-label="Меню профиля"
      title="Меню профиля"
      aria-haspopup="dialog"
      onClick={() => setPanel("menu")}
    >
      <Settings size={21} />
    </button>
  ) : (
    <Link className="games-history" aria-label="Моё поле" title="Моё поле" to="/my-field">
      <Goal size={20} />
    </Link>
  );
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
                      <PlayerOverview person={person} data={data} clubs={clubs} own={own} />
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
                  {own && settings && (
                    <button
                      className="pf-privacy"
                      onClick={() => setPanel("settings")}
                      aria-haspopup="dialog"
                    >
                      <SlidersHorizontal size={20} />
                      <span>
                        Профиль и доступ
                        <small>
                          {visible
                            ? "Открыто разделов для клубов · " + visible
                            : "Спортивные данные видны только вам"}
                        </small>
                      </span>
                      <ChevronRight size={17} />
                    </button>
                  )}
                  {!own && options.length > 1 && <p>Показаны данные, доступные в общих клубах.</p>}
                </>
              )}
            </div>
          </section>
        </div>
      )}
      <Presence>{own && panel === "menu" && (
        <ModalSheet open title="Мой профиль" className="games-sheet pf-sheet" onClose={close}>
          <div className="pf-links">
            <Link to="/cabinet/profile/edit">
              <Pencil />
              Изменить профиль
            </Link>
            {settings && (
              <button onClick={() => setPanel("settings")}>
                <SlidersHorizontal />
                Профиль и доступ
              </button>
            )}
            <Link to="/cabinet/profile?tab=coach">
              <GraduationCap />
              Данные тренера
            </Link>
            <Link to="/cabinet/profile?tab=account">
              <KeyRound />
              Доступ к аккаунту
            </Link>
            <Link to="/cabinet/notifications">
              <Bell />
              Уведомления и приглашения
            </Link>
            <Link to="/cabinet/profile?tab=notifications">
              <SlidersHorizontal />
              Настроить уведомления
            </Link>
            <Link to="/cabinet/profile?tab=personal">
              <Landmark />
              Реквизиты
            </Link>
            <Link to="/cabinet/profile?tab=location">
              <Goal />
              Домашнее поле
            </Link>
            <Link to="/cabinet/games">
              <CalendarDays />
              Мои игры
            </Link>
            <Link to="/cabinet/finance">
              <Wallet />
              Финансы и клубные кассы
            </Link>
            <Link to="/cabinet/community">
              <Megaphone />
              Кличи и поиск игроков
            </Link>
          </div>
        </ModalSheet>
      )}</Presence>
      <Presence>{own && panel === "settings" && settings && (
        <FootballSettings settings={settings} clubs={data.clubs} refresh={sport.refresh} close={close} />
      )}</Presence>
    </ProfileFrame>
  );
}
