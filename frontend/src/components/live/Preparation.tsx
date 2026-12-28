import { Presence } from "../ui/Presence";
import { useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleCheck,
  Clock3,
  MapPin,
  Minus,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  UserRound,
  X,
} from "lucide-react";
import type { GameSummary } from "../../types/domain";
import type { LiveControls, Team } from "../../types/live";
import { formatMatchWhen } from "../../utils/dates";
import { ModalSheet } from "../ui/ModalSheet";
import { ArenaDialog } from "./ArenaDialog";
import { Operator, RuleSettings } from "./Setup";
import { LobbyArt } from "../game/LobbyArt";
import { Backdrop, Gathering, Jersey, Pitch, type Scene } from "./Scenes";
import { CheckIn, Distribute, Face, Kit, Roles, TeamList } from "./PrepTeams";
import { attendance, exchange, rulesLabel, teamFormat, togglePin } from "./lineup";

type Props = LiveControls & {
  game: GameSummary;
  close: () => void;
  notices: ReactNode;
  startAtAttendance?: boolean;
};
type Step = "attendance" | "format" | "distribute" | "teams" | "roles" | "lineup" | "ready";
const backStep: Partial<Record<Step, Step>> = {
  format: "attendance",
  distribute: "format",
  teams: "format",
  roles: "teams",
  lineup: "roles",
  ready: "lineup",
};
const illustrations: Record<Step, Scene> = {
  attendance: "pitch",
  format: "format",
  distribute: "distribute",
  teams: "handshake",
  roles: "roles",
  lineup: "pitch",
  ready: "ready",
};
const panels = {
  rules: "Правила матча",
  operator: "Ведущий",
  shuffle: "Перемешать команды?",
  reset: "Распределить заново?",
  resize: "Изменить формат?",
  list: "Составы",
  discard: "Отменить изменения?",
};

export function Preparation(props: Props) {
  const { live, game, disabled, send, close, notices } = props;
  const { teams, people, size, version, allowed_actions: allowed } = live;
  const canEdit = allowed.includes("SetTeams");
  const ready = live.state === "ready";
  const { present, full, total, bench } = attendance(live);
  const [step, setStep] = useState<Step>(() => {
    if (ready || !canEdit) return "ready";
    if (props.startAtAttendance) return "attendance";
    if (full) return "teams";
    if (teams.length && bench.length) return "distribute";
    return present.length ? "format" : "attendance";
  });
  const [panel, setPanel] = useState<keyof typeof panels>();
  const [format, setFormat] = useState<{ count: number; size: number }>();
  const [draft, setDraft] = useState<{ version: number; teams: Team[] }>();
  const [selection, select] = useState<{ version: number; id: string; other?: string }>();
  const [roleIndex, setRoleIndex] = useState(0);
  const [destination, setDestination] = useState("");
  const [choice, choose] = useState("AB");
  const count = format?.count ?? (teams.length || game.teams_count || 2);
  const slots = format?.size ?? size;
  const remaining = present.length - slots * count;
  const proposed = teamFormat(teams, count, slots);
  const roles = draft?.version === version ? draft.teams : teams;
  const pair = teams.length === 3 && (canEdit || live.is_operator) ? choice : "AB";
  const first = teams.find((t) => t.id === pair[0]);
  const second = teams.find((t) => t.id === pair[1]);
  const current = selection?.version === version ? selection : null;
  const selected = people.find((p) => p.id === current?.id);
  const other = people.find((p) => p.id === current?.other);
  const pinned = teams.some((t) => t.pinned.includes(selected?.id));
  const changesKeeper = (a: string, b: string) =>
    teams.some((t) => t.keeper && (t.keeper === a || t.keeper === b));
  const changed =
    !!draft && draft.version === version && JSON.stringify(teams) !== JSON.stringify(roles);
  const stage: Step = !canEdit
    ? "ready"
    : !full && ["lineup", "roles", "ready"].includes(step)
      ? "teams"
      : step === "distribute" && (full || !bench.length)
        ? "teams"
        : step;
  const color =
    stage === "roles"
      ? roles[roleIndex]?.color
      : stage === "distribute"
        ? (
            teams.find((t) => t.id === destination && t.players.length < size) ??
            teams.find((t) => t.players.length < size)
          )?.color
        : stage === "format" || stage === "teams"
          ? teams[0]?.color
          : first?.color;
  const checking = stage === "attendance" && props.startAtAttendance;
  const scene = stage === "ready" && ready ? "pitch" : illustrations[stage];
  const closePanel = () => setPanel(undefined);
  function go(next: Step) {
    closePanel();
    select(undefined);
    setDraft(undefined);
    setRoleIndex(0);
    setDestination("");
    setStep(next);
  }
  const back = () => {
    if (panel) closePanel();
    else if (changed) setPanel("discard");
    else if (!canEdit || !backStep[stage]) close();
    else go(backStep[stage]);
  };
  const save = (next: Team[]) => send("SetTeams", { teams: next, size });
  async function applyFormat() {
    if (!proposed) return;
    if (count !== teams.length || slots !== size) {
      if (!(await send("SetTeams", { teams: proposed, size: slots }))) return;
    }
    setFormat(undefined);
    go("distribute");
  }
  async function shuffle() {
    if (await send("ShuffleTeams", { count: teams.length, size })) go("teams");
  }
  const askShuffle = () => (total ? setPanel("shuffle") : void shuffle());
  async function swap(a: string, b: string, confirmed = false) {
    if (!canEdit || disabled) return;
    if (!confirmed && changesKeeper(a, b)) {
      select({ id: a, other: b, version });
      return;
    }
    const saved = await save(exchange(live, a, b));
    if (saved) select({ id: a, version: saved.version });
  }
  function pick(id: string) {
    if (!selected || other) select({ version, id });
    else if (selected.id === id) select(undefined);
    else select({ version, id: selected.id, other: id });
  }

  const heading = (caption: ReactNode, title: string) => (
    <header>
      <small>{caption}</small>
      <h2>{title}</h2>
    </header>
  );
  const check = (
    <span className={remaining >= 0 ? "prep-check" : undefined}>
      {remaining >= 0 && <CircleCheck />}На месте · {present.length} из {people.length}
    </span>
  );
  const pairPicker = teams.length === 3 && (
    <label className="prep-pair">
      <span>На поле</span>
      <select
        value={pair}
        onChange={(e) => {
          choose(e.target.value);
          select(undefined);
        }}
      >
        {["AB", "AC", "BC"].map((p) => (
          <option key={p} value={p}>
            {p[0]} — {p[1]}
          </option>
        ))}
      </select>
    </label>
  );
  const list = (
    <button className="prep-link" onClick={() => setPanel("list")}>
      Составы{canEdit && !!bench.length && " · запас " + bench.length}
    </button>
  );
  const teamsTitle =
    total === present.length && full
      ? "Распределены все " + total
      : "В командах · " + total + " из " + size * teams.length;
  function content() {
    switch (stage) {
      case "attendance":
        return (
          <>
            {heading(game.title, "Явка")}
            <CheckIn {...props} />
            {live.people.length ? (
              <button className="main-action" onClick={() => go("format")}>
                Формат встречи <ArrowRight />
              </button>
            ) : (
              <button className="main-action" onClick={close}>
                Детали игры
              </button>
            )}
          </>
        );
      case "format":
        return (
          <>
            {heading(check, "Формат встречи")}
            <span>Команды</span>
            <div className="prep-row">
              {[2, 3].map((n) => (
                <button
                  key={n}
                  aria-pressed={count === n}
                  onClick={() => setFormat({ count: n, size: slots })}
                >
                  {n} команды
                </button>
              ))}
            </div>
            <div className="prep-spread">
              <span>Игроков в команде</span>
              <div className="prep-stepper">
                <button
                  aria-label="Уменьшить"
                  disabled={slots <= 2}
                  onClick={() => setFormat({ count, size: slots - 1 })}
                >
                  <Minus />
                </button>
                <b>{slots}</b>
                <button
                  aria-label="Увеличить"
                  disabled={slots >= 15}
                  onClick={() => setFormat({ count, size: slots + 1 })}
                >
                  <Plus />
                </button>
              </div>
            </div>
            <div className="prep-summary">
              {proposed?.map((t) => (
                <Jersey key={t.id} team={t} />
              ))}
              <span>
                {slots}×{slots} ·{" "}
                {remaining < 0
                  ? "Не хватает " + -remaining
                  : remaining
                    ? "Запас " + remaining
                    : "Без запасных"}
              </span>
            </div>
            {!proposed && (
              <small>Сначала открепите игроков, которые не помещаются в новый формат.</small>
            )}
            <div className="prep-row">
              <button className="prep-link" onClick={() => go("attendance")}>
                Проверить явку
              </button>
              {!!teams.length && (
                <button
                  className="prep-link"
                  onClick={() => {
                    setFormat(undefined);
                    go("teams");
                  }}
                >
                  К составам
                </button>
              )}
            </div>
            <button
              className="main-action"
              disabled={disabled || !proposed || remaining < 0}
              onClick={() =>
                total && (slots !== size || count !== teams.length) ? setPanel("resize") : applyFormat()
              }
            >
              К распределению <ArrowRight />
            </button>
          </>
        );
      case "distribute":
        return (
          <>
            {heading(game.title, "Распределение")}
            <Distribute
              {...props}
              side={destination}
              setSide={setDestination}
              shuffle={askShuffle}
              review={() => go("teams")}
            />
          </>
        );
      case "teams":
        return (
          <>
            {heading(teamsTitle, "Составы")}
            <TeamList key={version} {...props} edit />
            <div className="prep-row prep-reset">
              <button
                disabled={disabled || !teams.length || present.length < size * teams.length}
                onClick={askShuffle}
              >
                <Shuffle />
                Перемешать
              </button>
              <button
                aria-label="Распределить заново"
                title="Распределить заново"
                disabled={disabled || !teams.some((t) => t.players.length > t.pinned.length)}
                onClick={() => setPanel("reset")}
              >
                <RotateCcw />
              </button>
            </div>
            {full ? (
              <button className="main-action" disabled={disabled} onClick={() => go("roles")}>
                Форма и роли <ArrowRight />
              </button>
            ) : (
              <button
                className="main-action"
                onClick={() => go(bench.length && teams.length ? "distribute" : "format")}
              >
                {bench.length && teams.length ? "Распределить игроков" : "Проверить формат"}{" "}
                <ArrowRight />
              </button>
            )}
          </>
        );
      case "roles":
        return (
          <>
            {heading(game.title, "Форма и роли")}
            <Roles
              live={live}
              index={roles[roleIndex] ? roleIndex : 0}
              pick={setRoleIndex}
              key={version}
              teams={roles}
              change={(teams) => setDraft({ version, teams })}
            />
            <button
              className="main-action"
              disabled={disabled || roles.some((t) => !t.name.trim())}
              onClick={async () => {
                if (!changed || (await save(roles.map((t) => ({ ...t, name: t.name.trim() })))))
                  go("lineup");
              }}
            >
              {changed ? "Сохранить" : "К расстановке"} <ArrowRight />
            </button>
          </>
        );
      case "lineup":
        return (
          <>
            {heading(game.title, "Расстановка")}
            {pairPicker}
            <div className="prep-row">
              {[first, second].map((t) => (
                <button
                  key={t.id}
                  aria-pressed={!!selected && t.players.includes(selected.id)}
                  onClick={() => select({ version, id: t.players[0] })}
                >
                  <Kit team={t} />
                </button>
              ))}
            </div>
            {selected ? (
              <>
                <div className="prep-focus">
                  <Face person={selected} size={48} />
                  <span>
                    {selected.display_name}
                    <small>
                      №{selected.position}
                      {other ? " ↔ " + other.display_name + " №" + other.position : ""}
                    </small>
                  </span>
                  <button
                    disabled={disabled}
                    aria-pressed={pinned}
                    onClick={() => save(togglePin(teams, selected.id))}
                  >
                    <Pin />
                    {pinned ? "Открепить" : "Закрепить"}
                  </button>
                </div>
                {other && changesKeeper(selected.id, other.id) && (
                  <small>Поменяется и назначенный вратарь</small>
                )}
                {other ? (
                  <button disabled={disabled} onClick={() => swap(selected.id, other.id, true)}>
                    <ArrowLeftRight />
                    Поменять местами
                  </button>
                ) : (
                  <small>Выберите второго игрока для обмена</small>
                )}
              </>
            ) : (
              <p>Перетащите игрока на поле или выберите двоих по очереди</p>
            )}
            {list}
            <button className="main-action" disabled={disabled} onClick={() => go("ready")}>
              Готово <Check />
            </button>
          </>
        );
      case "ready": {
        const time = formatMatchWhen(game.start_at, game.duration_minutes).time;
        const holder = people.find((p) => p.id === live.operator_participant_id);
        const operator = live.is_operator ? "Вы" : holder?.display_name || "Назначен";
        const start = ready && allowed.includes("StartSession");
        return (
          <>
            {heading(
              canEdit ? check : game.title,
              ready ? "Команды готовы" : canEdit ? "Перед стартом" : "Подготовка",
            )}
            {full && (
              <div className="prep-row prep-ready-pair">
                {[first, second].map((t) => (
                  <Kit key={t.id} team={t} />
                ))}
                {teams.length === 3 && (canEdit || start) && (
                  <>
                    <ChevronDown />
                    <select
                      aria-label={live.is_operator ? "Первая пара" : "Показать пару"}
                      value={pair}
                      onChange={(e) => choose(e.target.value)}
                    >
                      {["AB", "AC", "BC"].map((p) => (
                        <option key={p} value={p}>
                          {p
                            .split("")
                            .map((id) => id + " · " + teams.find((t) => t.id === id).name)
                            .join(" — ")}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
            )}
            <div className="prep-place">
              <MapPin />
              {game.location?.title || game.location?.address || game.title} · {time}
            </div>
            {allowed.includes("SetRules") ? (
              <button className="prep-setting" onClick={() => setPanel("rules")}>
                <Clock3 />
                {rulesLabel(live.rules)}
                <ChevronDown />
              </button>
            ) : (
              <p>{rulesLabel(live.rules)}</p>
            )}
            {allowed.includes("GrantOperator") && (
              <button className="prep-setting" onClick={() => setPanel("operator")}>
                <UserRound />
                Ведущий · {operator}
                <ChevronDown />
              </button>
            )}
            {!!teams.length && list}
            {start ? (
              <button
                className="main-action"
                disabled={disabled || !full}
                onClick={() => send("StartSession", { pair: pair.split("") })}
              >
                <Play />
                Запустить матч
              </button>
            ) : allowed.includes("ReadySession") && !ready ? (
              <>
                <small>Таймер запускается отдельно</small>
                <button
                  className="main-action"
                  disabled={disabled || !full}
                  onClick={() => send("ReadySession")}
                >
                  Подтвердить готовность
                </button>
              </>
            ) : (
              <small>{ready ? "Ждём старта от ведущего" : "Организатор готовит составы"}</small>
            )}
          </>
        );
      }
    }
  }
  return (
    <ArenaDialog label="Подготовка к игре" back={back}>
      {!panel && <div className="arena-notices">{notices}</div>}
      <div
        className="arena-stage prep-stage"
        data-scene={checking ? "attendance" : scene}
        data-step={stage}
      >
        <div className="arena-scene">
          {checking ? (
            <LobbyArt scene="attendance" />
          ) : stage === "attendance" ? (
            <Gathering ids={present.map((p) => p.id)} />
          ) : scene === "pitch" && full ? (
            <Pitch
              live={live}
              pair={pair.split("")}
              key={version + pair}
              editor={
                stage === "lineup"
                  ? { selected: selected?.id, target: other?.id, disabled, pick, swap }
                  : undefined
              }
            />
          ) : (
            scene !== "pitch" && (
              <Backdrop
                scene={scene}
                first={color || "yellow"}
                second={(stage === "teams" || stage === "format" ? teams[1] : second)?.color || "blue"}
              />
            )
          )}
        </div>
        <nav aria-label="Подготовка">
          <button aria-label="Назад" onClick={back}>
            <ChevronLeft />
          </button>
          {canEdit && stage !== "attendance" && !changed && (
            <button aria-label="Детали игры" onClick={close}>
              <X />
            </button>
          )}
        </nav>
        <section key={stage} className="arena-card prep-card">
          {content()}
        </section>
      </div>
      <Presence>{panel && (
        <ModalSheet open onClose={closePanel} title={panels[panel]}>
          <div className="lv">
            {notices}
            {panel === "rules" && allowed.includes("SetRules") && (
              <RuleSettings {...props} key={version} close={closePanel} />
            )}
            {panel === "operator" && allowed.includes("GrantOperator") && (
              <Operator {...props} close={closePanel} />
            )}
            {panel === "shuffle" && canEdit && (
              <>
                <p>
                  Закреплённые игроки останутся в командах. Остальные, включая запасных, участвуют в
                  жеребьёвке.
                </p>
                <button className="main-action" disabled={disabled} onClick={shuffle}>
                  Перемешать
                </button>
              </>
            )}
            {panel === "reset" && canEdit && (
              <>
                <p>
                  В командах останутся только закреплённые игроки. Остальных можно будет распределить
                  вручную.
                </p>
                <button
                  className="main-action"
                  disabled={disabled}
                  onClick={async () => {
                    const reset = teams.map((t) => ({
                      ...t,
                      players: t.pinned,
                      ordered: false,
                      captain: t.pinned.includes(t.captain) ? t.captain : null,
                      keeper: t.pinned.includes(t.keeper) ? t.keeper : null,
                    }));
                    if (await save(reset)) go("distribute");
                  }}
                >
                  Распределить заново
                </button>
              </>
            )}
            {panel === "resize" && canEdit && (
              <>
                <p>
                  Встреча пройдёт в {count} команды по {slots}. Игроки без места попадут в запас.
                </p>
                <button
                  className="main-action"
                  disabled={disabled || !proposed || remaining < 0}
                  onClick={applyFormat}
                >
                  Применить формат
                </button>
              </>
            )}
            {panel === "list" && canEdit && stage === "lineup" && (
              <small>Перетащите за аватар или нажмите на двух игроков для обмена.</small>
            )}
            {panel === "list" && (
              <TeamList {...props} key={version} edit={canEdit && stage === "lineup"} />
            )}
            {panel === "discard" && (
              <>
                <p>Новые цвета, названия и роли не сохранятся.</p>
                <button onClick={() => go("teams")}>Вернуться без сохранения</button>
                <button className="main-action" onClick={closePanel}>
                  Продолжить настройку
                </button>
              </>
            )}
          </div>
        </ModalSheet>
      )}</Presence>
    </ArenaDialog>
  );
}
