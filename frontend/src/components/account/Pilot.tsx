import { useEffect, useState } from "react";
import { ChartNoAxesColumn, ChevronRight } from "lucide-react";
import { apiRequest } from "../../api/client";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { ModalSheet } from "../ui/ModalSheet";
import { pilotRows, share, type PilotReport } from "./pilotStats";

const date = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

function Results({ days }: { days: number }) {
  const [data, setData] = useState<PilotReport>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    apiRequest<PilotReport>("/ops/pilot?days=" + days, { signal, cache: "no-store" }).then(
      report => { if (!signal.aborted) setData(report); },
      err => { if (!signal.aborted) setError(err.message || "Не удалось загрузить сводку"); },
    );
    return () => controller.abort();
  }, [days, attempt]);

  if (error) return <ErrorState retry={() => retry(n => n + 1)}>{error}</ErrorState>;
  if (!data) return <LoadingState>Собираем сводку…</LoadingState>;
  const { scheduled, finished, cancelled } = data.games;
  return (
    <>
      <small>Все города · по времени начала игр<br />{date.format(new Date(data.start))} — {date.format(new Date(data.end))}</small>
      {scheduled === 0 ? (
        <p role="status">За этот период игр в расписании не было.</p>
      ) : (
        <>
          <dl className="ac-pilot-totals">
            <div><dt>Всего игр</dt><dd>{scheduled}</dd></div>
            <div><dt>Без итога</dt><dd>{scheduled - finished - cancelled}</dd></div>
            <div><dt>Отменено</dt><dd>{cancelled}</dd></div>
          </dl>
          {pilotRows(data).map(({ heading, rows, note }) => (
            <section key={heading} className="ac-pilot-group">
              <h3>{heading}</h3>
              <dl>
                {rows.map(([label, count, total]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <span>{total ? `${count} из ${total}` : "Нет данных"}</span>
                      <strong>{share(count, total)}</strong>
                    </dd>
                  </div>
                ))}
              </dl>
              <small>{note}</small>
            </section>
          ))}
        </>
      )}
    </>
  );
}

export function Pilot() {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(7);
  return (
    <>
      <button className="pf-privacy" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ChartNoAxesColumn size={21} />
        <span>Итоги пилота<small>Игры, участники, оплаты и LIVE</small></span>
        <ChevronRight size={17} />
      </button>
      <ModalSheet className="games-sheet pf-sheet ac-pilot" title="Итоги пилота" open={open} onClose={() => setOpen(false)}>
        <div className="games-days" role="group" aria-label="Период сводки">
          {[7, 30].map(n => (
            <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>За {n} дней</button>
          ))}
        </div>
        <Results key={days} days={days} />
      </ModalSheet>
    </>
  );
}
