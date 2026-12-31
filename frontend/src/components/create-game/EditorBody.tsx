import { useState, type ReactNode } from "react";
import { History, Users } from "lucide-react";
import { useGameData } from "../../hooks/useGameData";
import type { FieldLimits, GameSummary } from "../../types/domain";
import { calculateMatchCost, isTraining, paymentWhen } from "../../utils/createGame";
import { Poster, type PosterField } from "../game/MatchPoster";
import { gameTerms } from "../game/lobby";
import { ModalSheet } from "../ui/ModalSheet";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { changeFormat, endLabel, repeatConditions, type Draft, type Patch } from "./draft";
import { Format, Kind, Place, Terms, Training } from "./GameSteps";
import type { PickerMode } from "./FieldPicker";
import { NumberStepper } from "./NumberStepper";

const days = () =>
  Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() + i);
    return date;
  });
const dayKey = (date: Date) => date.toLocaleDateString("sv-SE");
const label = (date: Date) =>
  date.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "long" });

export function EditorBody({
  draft: d,
  update,
  limits,
  panel,
  select,
  pick,
  editing,
  children,
  history,
  repeated,
  repeat,
}: {
  draft: Draft;
  update: Patch;
  limits: FieldLimits;
  panel: PosterField;
  select: (panel: PosterField) => void;
  pick: (mode: PickerMode) => void;
  editing: boolean;
  children: ReactNode;
  history: ReturnType<typeof useGameData<GameSummary[]>>;
  repeated?: GameSummary;
  repeat: (game?: GameSummary) => void;
}) {
  const [past, setPast] = useState(false);
  const training = isTraining(d.kind);
  const options = { draft: d, update, limits };
  const rental = calculateMatchCost(d.hourlyRate, d.durationMinutes, d.maxPlayers).perPlayer;
  const fee = d.entryFee === undefined ? rental : Number(d.entryFee);
  const unit = d.entryFee === undefined ? "≈ " : "";
  const price = d.entryFee === null ? "+ Цена" : fee ? unit + fee + " ₴" : "Бесплатно";
  const format = training
    ? "Тренировка"
    : !d.teamFormat
      ? d.maxPlayers + " мест"
      : (d.teamsCount === "2" ? d.playersPerTeam : d.teamsCount) + "×" + d.playersPerTeam;
  const week = days();
  const start = new Date(d.date + "T" + d.time);
  const times = Array.from({ length: 5 }, (_, i) => {
    const mins =
      Math.min(1290, Math.max(0, (Number.isFinite(start.getTime()) ? start.getHours() : 19) * 60 - 60)) +
      30 * i;
    return String(Math.floor(mins / 60)).padStart(2, "0") + (mins % 60 ? ":30" : ":00");
  });
  const previous = history.data
    ?.filter(
      (g) =>
        g.status !== "cancelled" &&
        (!d.selectedClubId || d.city === g.city) &&
        !isTraining(g.kind) &&
        Date.parse(g.start_at) < Date.now(),
    )
    .sort((a, b) => Date.parse(b.start_at) - Date.parse(a.start_at));
  const locations = [
    ...new Map(
      previous
        ?.filter((g) => g.location && (!d.selectedClubId || g.city === d.city))
        .map((g) => [JSON.stringify(g.location), g]),
    ).values(),
  ].slice(0, 3);
  const mode = !editing && !training && !d.rental && !d.field;
  return (
    <>
      {mode && (
        <div className="ed-options ed-mode">
          <button type="button" aria-pressed={!!repeated} onClick={() => setPast(true)}>
            <History size={17} /> Повторить
          </button>
          <button type="button" aria-pressed={!repeated} onClick={() => repeat()}>
            <Users size={17} /> Сбор игроков
          </button>
        </div>
      )}
      <ModalSheet
        open={past}
        onClose={() => setPast(false)}
        title="Повторить игру"
        className="fb-skin ed-past"
      >
        <p>Дата останется выбранной, состав соберём заново.</p>
        {history.loading && <LoadingState />}
        {history.error && <ErrorState retry={history.refresh}>{history.error}</ErrorState>}
        {previous?.length === 0 && <p>Прошлых игр пока нет. Можно открыть сбор с нуля.</p>}
        {previous?.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => {
              repeat(g);
              setPast(false);
            }}
          >
            <small>
              {label(new Date(g.start_at))} · {repeatConditions(g).time}
            </small>
            <b>{g.location?.title || g.title}</b>
            {gameTerms(g).format} · {gameTerms(g).cost}
          </button>
        ))}
      </ModalSheet>
      <Poster
        status={
          editing
            ? "Правка"
            : repeated
              ? "Как " + label(new Date(repeated.start_at)).split(", ").pop()
              : "Черновик"
        }
        format={format}
        date={d.date ? label(new Date(d.date + "T12:00")) : "Выбрать дату"}
        time={d.time || "–:–"}
        end={endLabel(d)}
        title={d.title}
        venue={d.venue}
        address={d.venueAddress || d.baseDefaultLocation?.address}
        price={price}
        timing={d.entryFee === null ? "позже" : fee ? paymentWhen(d.kind, d.paymentTiming) : ""}
        selected={panel}
        edit={select}
      />
      {start.getTime() <= Date.now() && (
        <small role="alert">Начало уже прошло. Выберите другую дату или время.</small>
      )}
      <div className="ed-choices" key={panel}>
        {panel === "date" && (
          <>
            <label>
              Дата игры
              <input
                type="date"
                min={dayKey(week[0])}
                value={d.date}
                onChange={(e) => update({ date: e.target.value })}
              />
            </label>
            <div className="ed-options">
              {week.map((date) => (
                <button
                  type="button"
                  key={dayKey(date)}
                  aria-pressed={d.date === dayKey(date)}
                  onClick={() => update({ date: dayKey(date) })}
                >
                  {date.toLocaleDateString("ru", { weekday: "short" })}
                  <br />
                  {date.getDate()}
                </button>
              ))}
            </div>
          </>
        )}
        {panel === "schedule" && (
          <>
            <label>
              Начало
              <input type="time" value={d.time} onChange={(e) => update({ time: e.target.value })} />
            </label>
            <div className="ed-options">
              {times.map((time) => (
                <button
                  type="button"
                  key={time}
                  aria-pressed={d.time === time}
                  disabled={Date.parse(d.date + "T" + time) <= Date.now()}
                  onClick={() => update({ time })}
                >
                  {time}
                </button>
              ))}
            </div>
            <label>
              Длительность, мин
              <input
                type="number"
                inputMode="numeric"
                value={d.durationMinutes}
                min={limits.min_duration_minutes}
                max={limits.max_duration_minutes}
                onChange={(e) => update({ durationMinutes: e.target.value })}
              />
            </label>
            <div className="ed-options">
              {[60, 90, 120, 150].map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-pressed={+d.durationMinutes === n}
                  onClick={() => update({ durationMinutes: String(n) })}
                >
                  {Math.floor(n / 60)} ч{n % 60 ? " 30 мин" : ""}
                </button>
              ))}
            </div>
          </>
        )}
        {panel === "place" && (
          <>
            <button
              className="ed-choice"
              type="button"
              aria-pressed={!d.venue}
              onClick={() =>
                update({
                  venue: "",
                  baseDefaultLocation: null,
                  field: undefined,
                  rental: undefined,
                  venueHint: "",
                  venueAddress: "",
                  venueSetting: "",
                })
              }
            >
              Решим позже
            </button>
            {locations.map((g) => (
              <button
                className="ed-choice"
                type="button"
                key={g.id}
                onClick={() =>
                  update({
                    venue: repeatConditions(g).venue,
                    baseDefaultLocation: g.location,
                    city: g.city || d.city,
                    venueHint: "",
                    venueAddress: "",
                    venueSetting: "",
                    field: undefined,
                    rental: undefined,
                  })
                }
              >
                {g.location.title || g.location.address} · {g.city}
              </button>
            ))}
            <Place {...options} pick={pick} editing={editing} />
          </>
        )}
        {panel === "format" && (
          <>
            {!training && (
              <div className="ed-options">
                {[4, 5, 6, 7, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={d.teamFormat && +d.playersPerTeam === n && d.teamsCount === "2"}
                    onClick={() =>
                      update({
                        ...changeFormat("2", String(n), limits),
                        teamFormat: true,
                        flexible: editing && d.flexible,
                        targetPlayers: "",
                      })
                    }
                  >
                    {n}×{n}
                  </button>
                ))}
              </div>
            )}
            <Format {...options} editing={editing} />
            <div className="cg-step-row">
              Резерв
              {d.reserveLimit == null ? (
                <button type="button" onClick={() => update({ reserveLimit: "3" })}>
                  Без лимита · изменить
                </button>
              ) : (
                <NumberStepper
                  name="reserve_limit"
                  label="Мест в резерве"
                  min={0}
                  max={limits.max_players}
                  value={d.reserveLimit}
                  onChange={(reserveLimit) => update({ reserveLimit })}
                />
              )}
            </div>
            {!editing && (
              <label className="cg-link">
                <input
                  type="checkbox"
                  checked={!!d.organizerPlays}
                  onChange={(e) => update({ organizerPlays: e.target.checked })}
                />
                Я тоже играю
              </label>
            )}
          </>
        )}
        {panel === "terms" && (
          <>
            <label>
              С человека, ₴
              <input
                placeholder="Своя сумма"
                type="number"
                inputMode="numeric"
                min={0}
                value={d.entryFee ?? ""}
                onChange={(e) =>
                  update({ entryFee: e.target.value || null, hourlyRate: "0", paymentTiming: "after" })
                }
              />
            </label>
            <div className="ed-options">
              {["100", "150", "200", "250"].map((entryFee) => (
                <button
                  type="button"
                  key={entryFee}
                  aria-pressed={d.entryFee === entryFee}
                  onClick={() => update({ entryFee, hourlyRate: "0", paymentTiming: "after" })}
                >
                  {entryFee} ₴
                </button>
              ))}
            </div>
            <div className="ed-options">
              {[null, "0", undefined].map((entryFee, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={d.entryFee === entryFee}
                  onClick={() => update({ entryFee, hourlyRate: "0", paymentTiming: "after" })}
                >
                  {["Уточню позже", "Бесплатно", "Аренда / ч"][i]}
                </button>
              ))}
            </div>
            <Terms {...options} />
          </>
        )}
        {panel === "organizer" && (
          <>
            {!editing && (
              <label className="cg-link">
                <input
                  type="checkbox"
                  checked={!!d.organizerPlays}
                  onChange={(e) => update({ organizerPlays: e.target.checked })}
                />
                Я тоже играю
              </label>
            )}
            {!editing && <Kind {...options} />}
            {children}
            {!editing && training && <Training {...options} />}
          </>
        )}
      </div>
    </>
  );
}
