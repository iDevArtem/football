import { LoadingState } from "../components/ui/Feedback";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Trophy } from "lucide-react";
import { apiRequest } from "../api/client";
import { useGameData } from "../hooks/useGameData";
import { useToast } from "../components/ui/ToastContext";
import { deadline, readScores, ScoreFields } from "../components/football/Skills";
import type { Scores, Voting } from "../types/football";
import { ProfileFrame } from "../components/football/ProfileFrame";
import { Medal } from "../components/football/FootballProfile";

function Ballot({ data, refresh, path }: { data: Voting; refresh: () => Promise<void>; path: string }) {
  const { toast } = useToast();
  const [player, setPlayer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const targets = data.players.filter((p) => !p.self);
  const name = (id: string) => {
    const p = data.players.find((p) => p.id === id);
    return p ? p.name + " · №" + p.position : "Игрок";
  };
  useEffect(() => {
    if (data.closed) return;
    const timer = window.setTimeout(
      () => void refresh(),
      Math.max(100, data.deadline - data.server_now + 50),
    );
    return () => window.clearTimeout(timer);
  }, [data, refresh]);
  const cast = async (scores?: Scores) => {
    if (busy || !player) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest(path, {
        method: "POST",
        body: JSON.stringify({ session_id: data.session_id, target_id: player, scores }),
      });
      toast(scores ? "Оценка сохранена" : "Голос за MVP учтён");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить голос");
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  if (data.closed)
    return (
      <section className="fb-panel">
        <h2>
          <Trophy size={21} /> {data.winners.length > 1 ? "Игроки встречи" : "Игрок встречи"}
        </h2>
        {data.winners.length ? (
          data.winners.map((id) => <b key={id}>{name(id)}</b>)
        ) : (
          <p>За MVP проголосовало меньше трёх игроков. Победитель не определён.</p>
        )}
        {data.winners.length > 1 && <p>Одинаковое число голосов. Победа общая.</p>}
        <small>Голосование закрыто {deadline(data.deadline)}. Оценки навыков учтены в личных профилях.</small>
      </section>
    );
  return (
    <>
      <section className="fb-panel">
        <h2>Голосование до {deadline(data.deadline)}</h2>
        <p>
          Выберите одного MVP и оцените навыки других игроков. После отправки выбор сохраняется окончательно.
        </p>
        <small>
          Итоги откроются через 24 часа после подтверждения встречи. Для MVP нужны голоса хотя бы трёх
          игроков.
        </small>
        {targets.length ? (
          <label>
            Участник встречи
            <select
              value={player}
              disabled={busy}
              onChange={(e) => {
                setPlayer(e.target.value);
                setError("");
              }}
            >
              <option value="">Выберите игрока</option>
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {name(p.id)}
                  {data.rated.includes(p.id) ? " · оценён" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>В этой встрече нет других сыгравших игроков с аккаунтом.</p>
        )}
        {error && <p role="alert">{error}</p>}
        {data.my_mvp ? (
          <b>Ваш MVP · {name(data.my_mvp)}</b>
        ) : (
          <button disabled={!player || busy} className="fb-action" onClick={() => void cast()}>
            <Trophy size={18} /> Отдать голос за MVP
          </button>
        )}
      </section>
      {player && (
        <form
          className="fb-panel"
          key={player}
          onSubmit={(e) => {
            e.preventDefault();
            void cast(readScores(new FormData(e.currentTarget)));
          }}
        >
          <h2>Навыки · {name(player)}</h2>
          {data.rated.includes(player) ? (
            <p>Вы уже оценили этого игрока.</p>
          ) : (
            <>
              <small>Оцените каждый навык от 1 до 10. Оценка не влияет на выбор MVP.</small>
              <ScoreFields />
              <button className="fb-action" disabled={busy}>
                Отправить оценки
              </button>
            </>
          )}
        </form>
      )}
    </>
  );
}

export default function VotesPage() {
  const [params] = useSearchParams();
  const id = params.get("meeting");
  const path = id && /^[a-f0-9]{24}$/.test(id) ? "/football/games/" + id + "/votes" : null;
  const { data, error, loading, refresh } = useGameData<Voting>(path, 60000);
  return (
    <ProfileFrame back="/cabinet/profile?tab=rating">
      <div className="pf-layout pf-votes">
        <header className="pf-identity">
          <div className="pf-user">
            <Medal code="mvp" />
            <div>
              <h1>{data?.closed ? "Итоги MVP" : "Выбор MVP"}</h1>
              {data && <p>{data.title}</p>}
            </div>
          </div>
        </header>
        <section className="pf-panel" aria-label="Голосование после игры">
          <div className="pf-scroll fb board-form">
            {loading && <LoadingState>Загружаем голосование…</LoadingState>}
            {!path && <p>Выберите подтверждённую встречу в своей истории игр.</p>}
            {error && <p role="alert">{error}</p>}
            {data && (
              <>
                <Ballot key={id + ":" + data.session_id} data={data} path={path} refresh={refresh} />
              </>
            )}
            <Link className="games-secondary" to="/cabinet/profile?tab=rating">
              К статистике
            </Link>
          </div>
        </section>
      </div>
    </ProfileFrame>
  );
}
