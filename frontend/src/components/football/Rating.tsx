import { useState } from "react";
import { codes, skills, type Scores, type Feedback } from "../../types/football";
import { SkillBars } from "./Skills";
function xy(i: number, r: number) {
  const a = (Math.PI * i) / 3;
  return [156 + Math.sin(a) * r, 127 - Math.cos(a) * r];
}
function polygon(r: number, scores?: Scores) {
  return codes.map((k, i) => xy(i, r * (scores ? scores[k] / 10 : 1)).join(",")).join(" ");
}
function Radar({ peers, self }: { peers?: Scores; self?: Scores }) {
  return (
    <svg aria-hidden="true" className="pf-radar" viewBox="0 0 312 254">
      {[10, 8, 6, 4, 2].map((n) => (
        <polygon key={n} points={polygon(n * 9.5)} fill={n === 10 ? "#f3f6ef" : "none"} stroke="#cfdbce" />
      ))}
      {codes.map((k, i) => {
        const [x, y] = xy(i, 95),
          [tx, ty] = xy(i, 119);
        return (
          <g key={k}>
            <line x1={156} y1={127} x2={x} y2={y} stroke="#c8d4c5" />
            <text x={tx} y={ty} dominantBaseline="central" textAnchor="middle">
              {skills[k]}
            </text>
          </g>
        );
      })}
      {self && (
        <polygon
          points={polygon(95, self)}
          fill="#f7ab1638"
          stroke="#b46c08"
          strokeWidth={2.5}
          strokeDasharray="5 3"
        />
      )}
      {peers && <polygon points={polygon(95, peers)} fill="#26b66054" stroke="#026537" strokeWidth={2.5} />}
      {(peers || self) &&
        codes.map((k, i) => {
          const [x, y] = xy(i, (peers || self)[k] * 9.5);
          return (
            <circle
              key={k}
              cx={x}
              cy={y}
              r={4}
              stroke="white"
              strokeWidth={1.5}
              fill={peers ? "#026537" : "#b46c08"}
            />
          );
        })}
    </svg>
  );
}

export function Rating({ ratings, self, own }: { ratings?: Feedback; self?: Scores; own: boolean }) {
  const [solo, setSolo] = useState<"peers" | "self">();
  const peers = ratings?.scores;
  const both = !!(peers && self);
  const showPeers = peers && (!both || solo !== "self");
  const showSelf = self && (!both || solo !== "peers");
  return (
    <>
      <div className="pf-heading">
        <h2>Навыки</h2>
        <span>Шкала от 1 до 10</span>
      </div>
      {ratings && !peers && (
        <p>
          {own
            ? "Оценки игроков появятся после закрытия голосования, если вас оценят. Голосование длится 24 часа."
            : "Пока нет доступных оценок игроков."}
        </p>
      )}
      {(self || peers) && (
        <>
          <div className="pf-legend">
            {peers && (
              <button
                disabled={!both}
                aria-pressed={!!showPeers}
                onClick={() => setSolo(showPeers && showSelf ? "self" : undefined)}
              >
                Игроки · {ratings.raters}
              </button>
            )}
            {self && (
              <button
                disabled={!both}
                data-self
                aria-pressed={!!showSelf}
                onClick={() => setSolo(showPeers && showSelf ? "peers" : undefined)}
              >
                Самооценка
              </button>
            )}
          </div>
          <div className="pf-compare" data-self={!showPeers || undefined}>
            <Radar peers={showPeers ? peers : undefined} self={showSelf ? self : undefined} />
            {both && showPeers && showSelf ? (
              <table className="pf-ranks">
                <thead>
                  <tr>
                    <th>Навык</th>
                    <th>Игроки</th>
                    <th>Самооценка</th>
                  </tr>
                </thead>
                <tbody>
                  {codes.map((k) => (
                    <tr key={k}>
                      <th scope="row">{skills[k]}</th>
                      <td>{peers[k].toLocaleString("ru-RU")}</td>
                      <td>{self[k]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <SkillBars scores={showPeers ? peers : self} />
            )}
          </div>
        </>
      )}
      {ratings && (
        <p>
          У каждого оценщика одинаковый вес, даже если вы играли вместе несколько раз. Самооценка в рейтинг не
          входит.
        </p>
      )}
    </>
  );
}
