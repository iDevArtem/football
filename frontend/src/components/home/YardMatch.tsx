import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Info, Navigation } from "lucide-react";
import { Link } from "react-router-dom";
import { leaveGame } from "../../api/gameRoster";
import { useGameData } from "../../hooks/useGameData";
import { useGameJoin } from "../../hooks/useGameJoin";
import type { GameParticipant, GameSummary } from "../../types/domain";
import { GamePoster, Segments } from "../game/MatchPoster";
import { limeModel } from "../game/lime";
import { canRegister, directions, gameRoster, gameTerms, noPlaces, placeLabel } from "../game/lobby";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { ErrorState } from "../ui/Feedback";
import { KYIV_TIMEZONE, isPubliclyVisiblePlayer } from "./homeUtils";
import { acceptingReserves, freePlaces } from "./schedule";
import { SquadProfile } from "../football/PlayerCard";

import { SocialAuthButtons } from "../SocialAuthButtons";
import { ModalSheet } from "../ui/ModalSheet";
import { walk } from "./yardFeed";
import { pluralizeRu } from "../../utils/createGame";

export function YardRow({
  game: g,
  uid,
  time,
  km,
  day,
  selected,
  open,
}: {
  game: GameSummary;
  uid?: string;
  time: string;
  km?: number;
  day?: string;
  selected: boolean;
  open: () => void;
}) {
  const { mine, base } = gameRoster(g, uid);
  const free = freePlaces(g, Date.now());
  const cost = limeModel(g, Date.now()).cost;
  const note = mine
    ? mine.status === "reserve"
      ? mine.queue_number === null
        ? "Вы в ручном резерве"
        : "Вы в резерве"
      : "Вы в игре"
    : g.status === "game_started"
      ? "Идёт игра"
      : free
        ? free + pluralizeRu(free, " место", " места", " мест")
        : noPlaces(g)
          ? "Мест нет"
          : acceptingReserves(g, Date.now())
            ? "Резерв · " + g.reserve_count
            : "Запись закрыта";
  const faces = (
    <span className="yr-faces">
      {base
        .filter(isPubliclyVisiblePlayer)
        .slice(0, 3)
        .map((p) => (
          <PlayerAvatar key={p.id} name={p.display_name} avatarUrl={p.avatar_url} size={27} />
        ))}
    </span>
  );
  if (mine && day)
    return (
      <div className="hp-mine">
        <button className="yard-row" aria-pressed={selected} onClick={open}>
          <span>
            <Check size={16} /> {note}
            {mine.status === "reserve" && mine.queue_number != null && " · №" + mine.queue_number}
            <small>{day}</small>
          </span>
          <strong>{time}</strong>
          <b>{g.location?.title || g.title}</b>
          <small>{gameTerms(g).format}</small>
          <small>{[walk(km) || g.location?.address, cost || "Бесплатно"].filter(Boolean).join(" · ")}</small>
          {faces}
          <span className="yr-fill">
            {mine.status === "reserve"
              ? "В резерве " + g.reserve_count
              : g.confirmed_count + " из " + g.max_players}
            <ChevronRight size={18} />
          </span>
        </button>
        {mine.status === "reserve" && (
          <p>
            {mine.queue_number === null
              ? "В состав переводит организатор"
              : "Сообщим, когда освободится место"}
          </p>
        )}
      </div>
    );
  return (
    <button className="yard-row" aria-pressed={selected} onClick={open}>
      <strong>{time}</strong>
      <b>{g.location?.title || g.title}</b>
      <b>{cost || "Бесплатно"}</b>
      <small>{gameTerms(g).format}</small>
      <small>{walk(km) || g.location?.address || (g.location ? g.title : "Место уточним")}</small>
      <em data-free={!!free}>{note}</em>
      {faces}
      <span className="yr-fill">
        {g.confirmed_count} из {g.max_players}
        <Segments game={g} />
        <ChevronDown size={16} />
      </span>
    </button>
  );
}

export function Squad({ game, uid }: { game: GameSummary; uid?: string }) {
  const { base, reserve } = gameRoster(game, uid);
  const [player, view] = useState("");
  const vacancies = Math.max(0, game.max_players - game.confirmed_count);
  const slots = Math.min(vacancies, Math.max(0, 6 - game.confirmed_count));
  const visible = [...base, ...reserve].filter(isPubliclyVisiblePlayer);
  function person(p: GameParticipant) {
    const name = p.is_masked ? "Игрок" : p.user_id === uid && uid ? "Вы" : p.display_name || "Игрок";
    return (
      <button
        type="button"
        disabled={!uid || !isPubliclyVisiblePlayer(p)}
        key={p.id}
        onClick={() => view(p.id)}
        aria-label={name + " · " + placeLabel(p, base, reserve)}
      >
        <PlayerAvatar name={name} avatarUrl={p.is_masked ? null : p.avatar_url} />
        <span>{name.split(" ")[0]}</span>
      </button>
    );
  }
  return (
    <div className="yr-squad">
      <div>
        <b>
          Состав{" "}
          <span>
            {game.confirmed_count} из {game.max_players}
          </span>
        </b>
        <small>
          Резерв {game.reserve_count}
          {game.reserve_limit != null && "/" + game.reserve_limit}
        </small>
      </div>
      <div className="yr-grid">
        {base.map(person)}
        {Array.from({ length: slots }, (_, i) => (
          <span className="yr-slot" aria-hidden="true" key={"slot-" + i}>
            {i === slots - 1 && vacancies > slots ? "+" + (vacancies - i) : "+"}
          </span>
        ))}
      </div>
      {game.confirmed_count > base.length && <small>Имена участников недоступны</small>}
      {!!reserve.length && (
        <>
          <small>Резерв</small>
          <div className="yr-grid">{reserve.map(person)}</div>
        </>
      )}
      {player && visible.some((p) => p.id === player) && (
        <SquadProfile people={visible} id={player} view={view} uid={uid} />
      )}
    </div>
  );
}

export function YardMatch({
  initial,
  km,
  uid,
  refresh,
  open,
}: {
  initial: GameSummary;
  km?: number;
  uid?: string;
  refresh: () => Promise<unknown>;
  open: () => void;
}) {
  const detail = useGameData<GameSummary>("/games/" + initial.id);
  const game = detail.data ?? initial;
  const { mine, base, reserve: queue } = gameRoster(game, uid);
  const reload = () => Promise.all([detail.refresh(), refresh()]);
  const { join, joining, confirmation } = useGameJoin(game, reload);
  const lock = useRef(false);
  const [expanded, expand] = useState(false);
  const [authError, authMessage] = useState("");
  const [auth, setAuth] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const route = directions(game);
  const organizer = game.participants?.find(
    (p) => p.type === "player" && !p.is_masked && p.user_id && p.user_id === game.created_by,
  );
  async function leave() {
    if (lock.current) return;
    lock.current = true;
    setLeaving(true);
    setError("");
    try {
      await leaveGame(game.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выйти из состава");
    } finally {
      await reload();
      lock.current = false;
      setLeaving(false);
    }
  }
  if ([401, 403, 404].includes(detail.errorStatus ?? 0)) {
    return <ErrorState retry={reload}>{detail.error || "Игра недоступна"}</ErrorState>;
  }
  const available = canRegister(game);
  const busy = detail.loading || joining || leaving || !!detail.error;
  const reserve = acceptingReserves(game, Date.now());
  const model = limeModel(game, Date.now(), KYIV_TIMEZONE);
  return (
    <article className="yr-match">
      <GamePoster game={game} zone={KYIV_TIMEZONE} />
      <ModalSheet open={expanded} onClose={() => expand(false)} title="Детали игры" className="fb-skin">
        <div className="yr-extra">
          <b>{game.title}</b>
          <p>
            {[game.city, game.location?.title, game.location?.address, walk(km)].filter(Boolean).join(" · ")}
          </p>
          <p>
            Организатор · {game.is_owner ? "Вы" : organizer?.display_name || game.club_name || "Имя скрыто"}
          </p>
          <p>
            {gameTerms(game).cost} · {game.duration_minutes} мин
          </p>
          {[game.location?.setting, game.location?.hint, ...model.notes, game.program]
            .filter(Boolean)
            .map((x, i) => (
              <p key={i}>{x}</p>
            ))}
          {game.can_manage && <Link to={"/games/new?edit=" + game.id}>Изменить игру</Link>}
          {uid && !game.can_manage && (
            <button onClick={open}>
              Участники и приглашения
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      </ModalSheet>
      <Squad game={game} uid={uid} />
      {(detail.error || detail.stale || error) && (
        <ErrorState retry={reload}>{error || detail.error || detail.stale}</ErrorState>
      )}
      <div className="yr-actions">
        {mine && (
          <small>
            {mine.status === "reserve" && mine.queue_number === undefined
              ? "Вы в резерве"
              : placeLabel(mine, base, queue).replace(/^В /, "Вы в ")}
          </small>
        )}
        {game.can_manage && (
          <button className="fb-primary" onClick={open}>
            Управление игрой
          </button>
        )}
        <div className="yr-join">
          {available && mine ? (
            <button className="fb-secondary" disabled={busy} onClick={leave}>
              Отменить запись
            </button>
          ) : available && !noPlaces(game) ? (
            <button
              className={game.can_manage ? "fb-secondary" : "fb-primary"}
              disabled={busy}
              onClick={() => (uid ? join(reserve) : setAuth(true))}
            >
              {reserve ? "Встать в резерв" : "Записаться"}
            </button>
          ) : (
            <small>{!mine && noPlaces(game) ? "Мест нет" : "Запись закрыта"}</small>
          )}
          {route && (
            <a
              className="yr-icon"
              href={route}
              target="_blank"
              rel="noreferrer"
              aria-label="Маршрут"
              title={walk(km) || "Построить маршрут"}
            >
              <Navigation size={21} aria-hidden="true" />
            </a>
          )}
          <button
            className="yr-icon"
            aria-label="Детали игры"
            title="Детали игры"
            aria-haspopup="dialog"
            onClick={() => expand(true)}
          >
            <Info size={22} aria-hidden="true" />
          </button>
        </div>
      </div>
      <ModalSheet
        open={auth && !uid}
        onClose={() => setAuth(false)}
        title="Войти для записи"
        className="fb-skin"
      >
        <div className="hp-auth">
          <strong>
            {game.location?.title || game.title} · {model.start}
          </strong>
          <p>После входа вы вернётесь к этой игре.</p>
          <SocialAuthButtons onError={authMessage} />
          {authError && <p role="alert">{authError}</p>}
          <Link
            className="fb-primary"
            to={"/login?next=" + encodeURIComponent(location.pathname + location.search)}
          >
            Войти по логину
          </Link>
          <button className="fb-secondary" onClick={() => setAuth(false)}>
            Продолжить без входа
          </button>
        </div>
      </ModalSheet>
      {confirmation}
    </article>
  );
}
