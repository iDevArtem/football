import { Presence } from "../ui/Presence";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, LockKeyhole, Trophy, Clock3, Check, History } from "lucide-react";
import { awards, type Football, type Meeting } from "../../types/football";
import { measured, votePath } from "../../utils/football";
import { parseUtcDate } from "../../utils/dates";
import { ModalSheet } from "../ui/ModalSheet";
import { deadline, SkillBars } from "./Skills";
import {
  activeVotes,
  fieldTime,
  medalCodes,
  medalList,
  milestones,
  recentResults,
  type Award,
} from "./profile";

function date(at: string) {
  return (
    parseUtcDate(at)?.toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Europe/Kyiv",
    }) ?? ""
  );
}
const resultLabel = { won: "Победа", drawn: "Ничья", lost: "Поражение" };

export function VoteLinks({ history, first = false }: { history: Meeting[]; first?: boolean }) {
  const open = activeVotes(history, Date.now());
  return (
    <>
      {(first ? open.slice(0, 1) : open).map((row) => (
        <Link className="pf-vote" key={row.game_id} to={votePath(row.game_id)}>
          <Medal code="mvp" />
          <span>
            Выбрать MVP · {row.title}
            <small>До {deadline(row.vote_until)}</small>
          </span>
          <ChevronRight size={19} />
        </Link>
      ))}
    </>
  );
}

export function MeetingDetail({ row, own, close }: { row: Meeting; own: boolean; close: () => void }) {
  return (
    <ModalSheet open className="games-sheet pf-sheet" title={row.title} onClose={close}>
      <p>
        {date(row.start_at)} · Версия {row.revision}
        {own && row.mvp ? " · MVP" : ""}
      </p>
      {row.games.map((m) => (
        <div className="pf-game" key={m.match_id}>
          <small>
            №{m.match_id} · {resultLabel[m.outcome]}
          </small>
          <div>
            <span>{m.team}</span>
            <strong data-result={m.outcome}>{m.score.join(" : ")}</strong>
            <span>{m.against_team}</span>
          </div>
          {measured(m) && <small>{measured(m)}</small>}
        </div>
      ))}
      {own && row.feedback?.scores && (
        <>
          <h3>Оценки за встречу · {row.feedback.raters}</h3>
          <SkillBars scores={row.feedback.scores} />
        </>
      )}
      {own && (
        <Link className="games-secondary" to={votePath(row.game_id)}>
          <Trophy size={18} />
          {row.closed || row.vote_until <= Date.now() ? "Итоги MVP" : "Голосовать"}
        </Link>
      )}
      <Link className="games-action" to={"/cabinet/games/" + row.game_id}>
        Открыть игру
        <ChevronRight size={19} />
      </Link>
    </ModalSheet>
  );
}

function Totals({ stats, own }: { stats: Football["stats"]; own: boolean }) {
  if (!stats.meetings)
    return (
      <div className="pf-empty">
        <Medal code="debut" />
        <h2>Всё начинается с игры</h2>
        <p>
          {own
            ? "Результаты появятся, когда организатор подтвердит первую сыгранную встречу в LIVE."
            : "Нет доступных результатов."}
        </p>
        {own && (
          <Link to="/games" className="games-action">
            Найти игру
          </Link>
        )}
      </div>
    );
  return (
    <>
      <div className="pf-heading">
        <h2>Результаты</h2>
        <span>Встреч · {stats.meetings}</span>
      </div>
      <div className="pf-totals">
        <div className="pf-heading">
          <b>Мини-матчи · {stats.matches}</b>
          {stats.matches > 0 && <strong>{Math.round((100 * stats.won) / stats.matches)}% побед</strong>}
        </div>
        <div className="pf-stripe" aria-hidden="true">
          <i style={{ flex: stats.won }} />
          <i style={{ flex: stats.drawn }} />
          <i style={{ flex: stats.lost }} />
        </div>
        <div className="pf-counts">
          <span>
            <b>{stats.won}</b>Победы
          </span>
          <span>
            <b>{stats.drawn}</b>Ничьи
          </span>
          <span>
            <b>{stats.lost}</b>Поражения
          </span>
        </div>
      </div>
      <div className="pf-counts pf-individual">
        <span>
          <b>{stats.goals ?? "—"}</b>Голы
        </span>
        <span>
          <b>{stats.assists ?? "—"}</b>Ассисты
        </span>
        <span>
          <b>{fieldTime(stats.time_ms)}</b>На поле
        </span>
      </div>
      <p>
        Только отмеченные голы и передачи.{" "}
        {stats.timed_matches
          ? "Время измерено в " + stats.timed_matches + " из " + stats.matches + " мини-матчей."
          : "Время на поле не измерялось."}
      </p>
    </>
  );
}
export function Statistics({ data, own }: { data: Football; own: boolean }) {
  const [chosen, pick] = useState<string>();
  const history = data.history;
  const selected = history?.find((row) => row.game_id === chosen);
  const recent = recentResults(history ?? []);
  return (
    <>
      {data.stats && <Totals stats={data.stats} own={own} />}
      {own && history && <VoteLinks history={history} />}
      {!!recent.length && (
        <>
          <div className="pf-heading">
            <h2>Форма</h2>
            <span>Последние мини-матчи</span>
          </div>
          <div className="pf-form">
            {recent.map(({ row, game: m }) => (
              <button
                key={row.game_id + ":" + m.match_id}
                data-result={m.outcome}
                onClick={() => pick(row.game_id)}
                aria-label={row.title + " · " + resultLabel[m.outcome] + " " + m.score.join(" : ")}
              >
                {m.score.join(" : ")}
              </button>
            ))}
          </div>
        </>
      )}
      {history && (
        <>
          <div className="pf-heading">
            <h2>История встреч</h2>
            <History size={19} />
          </div>
          {!history.length && !data.stats && <p>Нет доступных встреч.</p>}
          <div className="pf-links">
            {history.map((row) => (
              <button key={row.game_id} onClick={() => pick(row.game_id)}>
                <span>
                  {row.title}
                  {row.mvp && own && <strong> · MVP</strong>}
                  <small>{date(row.start_at)}</small>
                </span>
                {row.won != null && (
                  <small>
                    {row.won} В · {row.drawn} Н · {row.lost} П
                  </small>
                )}
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
        </>
      )}
      <Presence>{selected && <MeetingDetail row={selected} own={own} close={() => pick(undefined)} />}</Presence>
    </>
  );
}
export function Medal({ code }: { code: Award }) {
  const n = medalCodes.indexOf(code);
  return (
    <span
      className="pf-medal"
      aria-hidden="true"
      style={{ backgroundPosition: (n % 3) * 50 + "% " + (n < 3 ? 0 : 100) + "%" }}
    />
  );
}
export function Achievements({ data, own }: { data: Football; own: boolean }) {
  const list = medalList(data, own);
  const [chosen, pick] = useState<Award>();
  const item = list.find((x) => x.code === chosen);
  const source = item?.source;
  return (
    <>
      <div className="pf-heading">
        <h2>Достижения</h2>
        {own && (
          <strong>
            {data.achievements.length} из {list.length}
          </strong>
        )}
      </div>
      {!list.length && <p>Нет доступных наград.</p>}
      <div className="pf-collection">
        {list.map(({ code, earned }) => (
          <button
            key={code}
            data-earned={earned}
            onClick={() => pick(code)}
            aria-label={awards[code] + (earned ? " · получено" : " · ещё не получено")}
          >
            {earned ? <Check size={16} /> : <LockKeyhole size={15} />}
            <Medal code={code} />
            <b>{awards[code]}</b>
          </button>
        ))}
      </div>
      {own && (
        <p>
          Награды учитывают подтверждённые результаты LIVE. Выберите значок, чтобы узнать условия или открыть
          встречу.
        </p>
      )}
      <Presence>{item && (
        <ModalSheet
          open
          className="games-sheet pf-sheet"
          title={awards[chosen]}
          onClose={() => pick(undefined)}
        >
          <div className="pf-prize">
            <Medal code={chosen} />
            <b>{item.earned ? "Награда получена" : "Как получить"}</b>
            <p>{milestones[chosen]}</p>
            {chosen === "five" && own && !item.earned && data.stats && (
              <strong>Встреч · {data.stats.meetings} из 5</strong>
            )}
            {chosen === "mvp" && <p>Для выбора MVP нужны голоса хотя бы трёх игроков.</p>}
          </div>
          {source?.game_id && (
            <Link className="pf-vote" to={"/cabinet/games/" + source.game_id}>
              <Clock3 size={21} />
              <span>
                {source.title}
                <small>
                  {date(source.start_at)} · Версия {source.revision}
                </small>
              </span>
              <ChevronRight size={18} />
            </Link>
          )}
        </ModalSheet>
      )}</Presence>
    </>
  );
}
