import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronLeft, ChevronRight, MapPin, Trophy, Navigation } from "lucide-react";
import { apiRequest } from "../../api/client";
import { useGameData } from "../../hooks/useGameData";
import { useLiveSession } from "../../hooks/useLiveSession";
import type { GameSummary } from "../../types/domain";
import type { Meeting, Voting } from "../../types/football";
import type { Live, Team } from "../../types/live";
import { parseUtcDate } from "../../utils/dates";
import { remaining, clockText } from "../../utils/liveClock";
import { votePath } from "../../utils/football";
import { positions } from "../community/shared";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { directions, gameTerms, gameRoster } from "../game/lobby";
import { deadline } from "../football/Skills";
import { formatHomeMatchWhen, getMatchVenue, KYIV_TIMEZONE } from "./homeUtils";
import { Brand, Formation } from "./HomePitch";
import { scoreLine } from "./schedule";
import { fieldTeams, myEntry } from "./field";
import { distance, walk, type Point } from "./yardFeed";

type Props = {
  game?: GameSummary;
  uid: string;
  result?: Meeting;
  city: string;
  origin?: Point;
  changeCity: () => void;
  done: () => void;
};
type View = "main" | "field" | "teams" | "events" | "vote";
function Kit({ side, color }: { side: number; color?: string }) {
  return <i className="hp-kit" data-side={side % 2} data-color={color} />;
}
function Score({ names, score, colors }: { names: string[]; score: string; colors?: string[] }) {
  return (
    <span className="hp-score">
      {names.map((name, i) => (
        <span key={i}>
          <Kit side={i} color={colors?.[i]} />
          {name}
        </span>
      ))}
      <strong>{score}</strong>
    </span>
  );
}
function Goals({ live, limit }: { live: Live; limit?: number }) {
  const match = live.current_match ?? live.matches[live.matches.length - 1];
  const score = [0, 0];
  const goals = live.goals
    .filter((g) => !g.void && g.match_id === match.id)
    .map((g) => {
      const who = live.people.find((p) => p.id === g.scorer_id);
      const side = match.pair.indexOf(g.team_id);
      score[side]++;
      return (
        <div className="hp-goal" key={g.id}>
          <small>
            {g.added_later
              ? "Позже"
              : new Date(g.at).toLocaleTimeString("ru", {
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: KYIV_TIMEZONE,
                })}
          </small>
          <i data-side={side} />
          <PlayerAvatar
            size={32}
            name={who && !who.is_masked ? who.display_name : "Игрок"}
            avatarUrl={!who?.is_masked && who?.avatar_url}
          />
          <span>{who && !who.is_masked ? who.display_name : "Гол · " + g.team_id}</span>
          <b>{score.join(" : ")}</b>
        </div>
      );
    })
    .reverse();
  return <>{goals.length ? goals.slice(0, limit) : <p>Голов пока нет</p>}</>;
}
function Ballot({
  result,
  game,
  choosing,
  choose,
  done,
}: {
  result: Meeting;
  game?: GameSummary;
  choosing: boolean;
  choose: (value: boolean) => void;
  done: () => void;
}) {
  const path = "/football/games/" + result.game_id + "/votes";
  const { data, refresh, loading, error, stale } = useGameData<Voting>(path, 30000);
  const [picked, pick] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const targets = data?.players.filter((p) => !p.self) ?? [];
  const selected = targets.find((p) => p.id === picked);
  const voted = data?.my_mvp;
  const closed = data?.closed;
  const winners = data?.winners ?? [];
  useEffect(() => {
    if (!data || closed) return;
    const t = setTimeout(refresh, Math.max(100, data.deadline - data.server_now + 60));
    return () => clearTimeout(t);
  }, [data, refresh, closed]);
  useEffect(() => {
    if (choosing && (closed || voted || error)) choose(false);
  }, [choosing, closed, voted, error]);
  useEffect(() => {
    pick("");
    setMessage("");
  }, [data?.session_id]);
  function face(id: string, size = 46) {
    const entry = data.players.find((p) => p.id === id);
    const player = game?.participants?.find((p) => p.id === id && !p.is_masked);
    return <PlayerAvatar name={entry?.name} avatarUrl={player?.avatar_url} size={size} />;
  }
  async function send() {
    if (!selected || busy || stale || closed || voted) return;
    setBusy(true);
    setMessage("");
    try {
      await apiRequest(path, {
        method: "POST",
        body: JSON.stringify({ session_id: data.session_id, target_id: picked }),
      });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Не удалось отправить голос");
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  const warning = (error || message || stale) && (
    <ErrorState retry={refresh}>{error || message || stale}</ErrorState>
  );
  if (choosing && data && !closed && !voted)
    return (
      <>
        <h2>Кто ваш MVP?</h2>
        <small>Один голос за игрока любой команды. Изменить выбор нельзя.</small>
        <div className="hp-votes">
          {targets.map((p) => (
            <button key={p.id} disabled={busy} aria-pressed={p.id === picked} onClick={() => pick(p.id)}>
              {face(p.id, 54)}
              <span>{p.name}</span>
              {p.id === picked && <Check />}
            </button>
          ))}
          <span>
            <Trophy />
            MVP
          </span>
        </div>
        {warning}
        <footer>
          <button className="fb-primary" disabled={!selected || busy || !!stale} onClick={send}>
            {selected ? "Отдать голос · " + selected.name : "Выберите игрока"}
          </button>
        </footer>
      </>
    );
  return (
    <>
      {closed && (
        <>
          <h2>
            {winners.length > 1 ? "Игроки матча" : "Игрок матча"} <Trophy />
          </h2>
          {winners.map((id) => (
            <div key={id} className="hp-winner">
              {face(id, 70)}
              {data.players.find((p) => p.id === id)?.name || "Игрок"}
            </div>
          ))}
          {!winners.length && <p>Для определения MVP нужно хотя бы три голоса.</p>}
        </>
      )}
      <h2>Ваша статистика</h2>
      <div className="hp-stats">
        <span>
          {result.goals ?? "—"}
          <small>Голы</small>
        </span>
        <span>
          {result.assists ?? "—"}
          <small>Передачи</small>
        </span>
        <span>
          {result.time_ms != null ? Math.floor(result.time_ms / 60000) + "′" : "—"}
          <small>На поле</small>
        </span>
      </div>
      {loading && <LoadingState />}
      {warning}
      {data &&
        !closed &&
        (voted ? (
          <>
            <h2>
              <Check /> Голос принят
            </h2>
            <div className="hp-person">
              {face(voted)}
              <span>
                {data.players.find((p) => p.id === voted)?.name}
                <small>Ваш выбор</small>
              </span>
            </div>
          </>
        ) : targets.length ? (
          <>
            <h2>
              <Trophy /> Кто сыграл лучше всех?
            </h2>
            <small>Выберите одного игрока встречи</small>
            <div className="hp-vote-faces">
              {targets.slice(0, 6).map((p) => (
                <span key={p.id}>{face(p.id)}</span>
              ))}
              {targets.length > 6 && <small>Ещё {targets.length - 6}</small>}
            </div>
          </>
        ) : (
          <p>Нет других кандидатов с аккаунтом.</p>
        ))}
      {data && !closed && (
        <p>
          {voted ? "Итоги" : "Голосование до"} {deadline(data.deadline)}
        </p>
      )}
      {voted && !closed && (
        <Link className="hp-link" to={votePath(result.game_id)}>
          Оценки игроков <ChevronRight size={15} />
        </Link>
      )}
      <footer>
        {data && !voted && !closed && targets.length > 0 ? (
          <>
            <button className="fb-primary" onClick={() => choose(true)}>
              Выбрать MVP
            </button>
          </>
        ) : (
          <button className="fb-primary" onClick={done}>
            К ближайшим играм
          </button>
        )}
      </footer>
    </>
  );
}

export function YardMoment({ game: initial, uid, result, city, origin, changeCity, done }: Props) {
  const [view, set] = useState<View>("main");
  const id = initial?.id ?? result.game_id;
  const details = useGameData<GameSummary>("/games/" + id);
  const game = details.data ?? initial;
  const summary = game?.live_summary ?? {};
  const report = useGameData<Live>(result && summary.can_open ? "/games/" + id + "/live" : null, 60000);
  const session = useLiveSession(id, summary, !result && !!summary.can_open, details.refresh);
  const live =
    !result && summary.can_open && (!summary.session_id || summary.session_id === session.live?.session_id)
      ? session.live
      : null;
  const [tick, update] = useState(performance.now());
  useEffect(() => {
    if (result || session.stale) return;
    const timer = setInterval(() => update(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [result, session.stale]);
  const line = live && scoreLine(live);
  const final = result?.games[result.games.length - 1];
  const field = view === "field" && !!line && !!live.current_match;
  const extra = view !== "main" && view !== "field";
  const teams = game ? fieldTeams(game, live) : [];
  const playerId = game && myEntry(game, uid)?.id;
  const mine = teams.find((t) => t.players.includes(playerId));
  const people = live?.people ?? game?.participants ?? [];
  const matchPath = "/cabinet/games/" + id;
  const timer = live?.clocks.period;
  const time =
    timer && !session.stale
      ? clockText(remaining(timer, Math.max(tick, session.syncTime) + session.offset))
      : "";
  const venue = game && getMatchVenue(game);
  const sidesById =
    report.data?.state === "final" && report.data.result?.revision === result?.revision
      ? report.data.teams
      : [];
  const lastPair = final && [final.team, final.against_team].map((id) => sidesById.find((t) => t.id === id));
  const names = final
    ? [lastPair[0]?.name || final.team, lastPair[1]?.name || final.against_team]
    : line
      ? [line.left.name || line.left.id, line.right.name || line.right.id]
      : [];
  const scored = final ? final.score.join(" : ") : line?.score;
  const score = scored && (
    <Score
      names={names}
      score={scored}
      colors={line ? [line.left.color, line.right.color] : lastPair?.map((team) => team?.color)}
    />
  );
  const minutes = game && Math.ceil((parseUtcDate(game.start_at)?.getTime() - Date.now()) / 60000);
  const started = game?.status === "game_started";
  function face(id: string, size = 40, label = false) {
    const p = people.find((item) => item.id === id);
    const name = id === playerId ? "Вы" : p && !p.is_masked ? p.display_name : "Игрок";
    return (
      <span key={id} className="hp-person">
        <PlayerAvatar size={size} name={name} avatarUrl={p && !p.is_masked ? p.avatar_url : null} />
        {label && (
          <span>
            {name?.split(" ")[0]}
            {extra && <small>{!p?.is_masked && positions[p?.primary_position]}</small>}
          </span>
        )}
      </span>
    );
  }
  function strip(t: Team, side: number) {
    return (
      <div className="hp-strip" key={t.id}>
        <Kit side={side} color={t.color} />
        {t.players.map((id) => face(id, 37))}
      </div>
    );
  }
  useEffect(() => {
    if ((view === "field" && !field) || (view === "events" && !line) || (view === "teams" && line))
      set("main");
  }, [view, field, !!line]);
  const back = () => set("main");
  const open = (
    <Link className="fb-primary" to={matchPath}>
      Открыть матч
    </Link>
  );
  const sides = live?.teams.length
    ? teams
    : [{ ...teams[0], id: "all", name: "Состав", players: gameRoster(game, uid).base.map((p) => p.id) }];
  const selected = live?.teams.length && mine ? mine : sides[0];
  const pending = game && !line && !result;
  const route = game && directions(game);
  const level = extra ? 2 : field ? 0 : 1;
  return (
    <>
      <div className="yard-scene hp-moment" data-level={level}>
        {extra ? (
          <Brand />
        ) : field ? (
          <>
            <Formation game={game} uid={uid} live={live} />
            <button className="hp-mini" onClick={back}>
              ● {time}
              <Kit side={0} color={line.left.color} />
              {scored}
              <Kit side={1} color={line.right.color} />
            </button>
          </>
        ) : pending ? (
          <>
            <Brand />
            <div className="hp-sides">
              {sides.slice(0, 2).map((t, i) => (
                <button key={t.id} onClick={() => set("teams")}>
                  <b>
                    <Kit side={i} color={t.color} />
                    {t.name || t.id}
                  </b>
                  <span>{t.players.slice(0, 5).map((id) => face(id, 31))}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="hp-scoreboard">
            <b data-live={!!line}>
              {result ? "Матч окончен" : live?.state === "running" ? "●　LIVE" : line?.caption}
            </b>
            <span>
              {result?.title || [venue, game && gameTerms(game).format].filter(Boolean).join(" · ")}
            </span>
            <button
              disabled={!line || !live.current_match}
              aria-label={
                field || !live?.current_match
                  ? names.join(" — ") + " · " + scored
                  : "Матч на поле · " + scored
              }
              onClick={() => set("field")}
            >
              {score}
            </button>
            <strong>
              {final
                ? { won: "Победа", drawn: "Ничья", lost: "Поражение" }[final.outcome]
                : session.stale
                  ? "Обновляем счёт…"
                  : time}
            </strong>
            {live?.state === "running" && line && <span>{line.caption}</span>}
            {final && (
              <span>
                {result.games.length > 1 ? "Последний матч · " : ""}Ваша команда · {names[0]}
              </span>
            )}
          </div>
        )}
      </div>
      <section className="yard-board hp-panel" data-level={level}>
        <button
          className="yard-grab"
          aria-label={extra || field ? "Назад" : "К ближайшим играм"}
          onClick={extra || field ? back : done}
        >
          <i />
        </button>
        {extra && (
          <div className="yr-heading">
            <button onClick={back}>
              <ChevronLeft size={16} />
              {result ? "К результату" : line ? "К матчу" : "К игре"}
            </button>
            <button onClick={changeCity}>
              <MapPin size={14} />
              <span>{city}</span>
            </button>
          </div>
        )}
        <div className="yard-scroll" key={view}>
          {result ? (
            <Ballot
              result={result}
              game={game}
              choosing={view === "vote"}
              choose={(on) => set(on ? "vote" : "main")}
              done={done}
            />
          ) : (
            <>
              {(details.error || details.stale || session.message) && (
                <ErrorState retry={details.refresh}>
                  {details.error || details.stale || session.message}
                </ErrorState>
              )}
              {line ? (
                <>
                  <h2>
                    {field ? "Последний гол" : "События матча"}
                    {!extra && (
                      <button onClick={field ? back : () => set("events")}>
                        {field ? "К табло" : "Все"} <ChevronRight size={15} />
                      </button>
                    )}
                  </h2>
                  {extra && (
                    <>
                      <div className="hp-score-flat">
                        {score}
                        <small>
                          {time} · {line.caption}
                        </small>
                      </div>
                      <h3>Голы</h3>
                    </>
                  )}
                  <Goals live={live} limit={field ? 1 : extra ? undefined : 3} />
                  {!field && (
                    <>
                      <h3>{extra ? "Составы" : "На поле"}</h3>
                      {[line.left, line.right].map((t, i) => strip(teams.find((s) => s.id === t.id) ?? t, i))}
                      {extra &&
                        live.current_match?.substitutions?.map((s) => (
                          <div className="hp-goal" key={s.at}>
                            {face(s.outgoing_id, 28, true)} → {face(s.incoming_id, 28, true)}
                          </div>
                        ))}
                    </>
                  )}
                  {!field && !extra && game.can_manage && open}
                </>
              ) : view === "teams" ? (
                <>
                  <h2>{live?.teams.length ? "Моя команда" : "Состав игры"}</h2>
                  <div className="hp-columns">
                    {sides.map((t, i) => (
                      <div key={t.id}>
                        <b>
                          <Kit side={i} color={t.color} />
                          {t.name || t.id}
                          {t === mine && live?.teams.length ? " · Вы здесь" : ""}
                        </b>
                        {t.players.map((id) => face(id, 42, true))}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <h2>
                    {started ? "Игра началась" : "Скоро игра"}
                    {minutes > 0 && <small>Через {minutes} мин</small>}
                  </h2>
                  <div className="hp-venue">
                    <strong>{formatHomeMatchWhen(game.start_at, game.duration_minutes).time}</strong>
                    <span>
                      {venue}
                      <small>{game.location?.address}</small>
                    </span>
                  </div>
                  {route && (
                    <a className="hp-link" href={route} target="_blank" rel="noreferrer">
                      <Navigation size={16} />
                      {walk(distance(origin, game))} Построить маршрут
                    </a>
                  )}
                  <h3>
                    {selected.name || selected.id}
                    <button onClick={() => set("teams")}>
                      {sides.length === 2 ? "Обе команды" : "Весь состав"}
                      <ChevronRight size={15} />
                    </button>
                  </h3>
                  <div className="hp-line">{selected.players.map((id) => face(id, 42, true))}</div>
                  <p>Участие　{gameTerms(game).cost}</p>
                  <p>
                    Формат　{gameTerms(game).format} · {game.confirmed_count} из {game.max_players}
                  </p>
                  <footer>{open}</footer>
                </>
              )}
              {!extra && !field && (
                <button className="hp-link" onClick={done}>
                  К ближайшим играм
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </>
  );
}
