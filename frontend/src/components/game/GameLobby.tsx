import { Presence } from "../ui/Presence";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Ellipsis,
  LockKeyhole,
  MapPin,
  Navigation,
  Plus,
  Share,
  UserPlus,
  Users,
} from "lucide-react";
import { RosterEditor, type RosterChange, actionLabels } from "./RosterEditor";
import type { GameParticipant, GameSummary } from "../../types/domain";
import { useTelegram } from "../../hooks/useTelegram";
import { openMapsLocation } from "../../utils/pwa";
import { formatMatchWhen } from "../../utils/dates";
import { ArenaDialog } from "../live/ArenaDialog";
import { Gathering } from "../live/Scenes";
import { ModalSheet } from "../ui/ModalSheet";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { countLabel, turnout, canRegister, directions, endTime, type gameRoster, placeLabel, gameTerms } from "./lobby";
import { LobbyArt, type LobbyScene } from "./LobbyArt";
import "../live/live.css";
import "../live/arena.css";
import "../live/preparation.css";
import "./lobby.css";

type Props = {
  game: GameSummary;
  roster: ReturnType<typeof gameRoster>;
  loading: boolean;
  error?: string;
  close: () => void;
  refresh: () => Promise<void>;
  share: () => void;
  join: () => void;
  leave: () => void;
  friends?: () => void;
  guestLimit?: number;
  live?: ReactNode;
  settings?: ReactNode;
  notice?: ReactNode;
  arrange?: () => void;
  children: ReactNode;
};
type Side = "confirmed" | "reserve";
function Avatar({ p, size = 44 }: { p: GameParticipant; size?: number }) {
  return (
    <PlayerAvatar
      size={size}
      name={p.is_masked ? "?" : p.display_name}
      avatarUrl={p.is_masked ? null : p.avatar_url}
    />
  );
}

export function GameLobby(props: Props) {
  const { game, loading, close, share, join, leave, friends, refresh, guestLimit } = props;
  const { base, reserve, mine, next } = props.roster;
  const manager = game.can_manage;
  const full = game.status === "full" || game.confirmed_count >= game.max_players;
  const open = canRegister(game);
  const [personal, setPersonal] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [side, setSide] = useState<Side>();
  const [selected, select] = useState("");
  const [panel, setPanel] = useState<"menu" | "add" | RosterChange>();
  const { tg } = useTelegram();
  const showPersonal = !manager || personal;
  const list = rosterOpen;
  const currentSide =
    side ?? ((showPersonal && mine?.status === "reserve") ? "reserve" : "confirmed");
  const entries = currentSide === "reserve" ? reserve : base;
  const target = list && manager ? entries.find((p) => p.id === selected) : undefined;
  const venue =
    game.location?.title?.trim() || game.location?.address?.trim() || game.city || "Площадка уточняется";
  const route = directions(game);
  const when = formatMatchWhen(game.start_at, game.duration_minutes);
  const date = when.dayLabel + ", " + when.time + endTime(game);
  const mineLabel = mine && placeLabel(mine, base, reserve).replace(/^В /, "Вы в ");
  const scene: LobbyScene = target
    ? "manage"
    : list && currentSide === "reserve" && reserve.length
      ? "bench"
      : !list && showPersonal
        ? "player"
        : !base.length
          ? "empty"
          : "warmup";
  const useField = scene === "warmup" && base.length < 6;
  const title = manager ? "Управление составом" : "Состав";
  const hide = () => setPanel(undefined);
  function back() {
    if (panel) hide();
    else if (target) select("");
    else if (rosterOpen) {
      setRosterOpen(false);
      setSide(undefined);
    } else if (personal) setPersonal(false);
    else close();
  }
  function openList() {
    setSide(currentSide);
    setRosterOpen(true);
    select("");
  }
  function confirm(to: RosterChange["to"]) {
    setPanel({ id: target.id, from: target.status, to });
  }
  function goRoute() {
    if (!route) return;
    if (tg?.isVersionAtLeast("6.1")) tg.openLink(route);
    else openMapsLocation(route);
  }
  const header = (label: ReactNode, title: string) => (
    <header>
      <div className="lobby-top">
        <span>{label}</span>
        {!manager && !list && (
          <button aria-label="Поделиться игрой" onClick={share}>
            <Share />
          </button>
        )}
        <button aria-label="Меню игры" onClick={() => setPanel("menu")}>
          <Ellipsis />
        </button>
      </div>
      <h2 title={title}>{title}</h2>
    </header>
  );
  const status = (
    <span className={"lobby-status" + (open ? " is-open" : "")}>
      {game.is_public ? <i /> : <LockKeyhole />}
      {open ? (full ? "Запись в резерв" : "Запись открыта") : "Запись закрыта"}
    </span>
  );
  const { format, cost } = gameTerms(game);
  const info = (
    <div className="lobby-info">
      <div>
        <MapPin />
        <span>{venue}{!game.location && game.city && " · Поле уточняется"}</span>
      </div>
      <div>
        <Clock3 />
        {date}
      </div>
      <div><Users />{format && format !== game.title && format + " · "}{cost}</div>
      {game.coach && <div>Тренер · {game.coach}</div>}
      {game.can_collect_advance && <Link to={"/cabinet/finance?game=" + game.id}>Предоплаты игроков</Link>}
      {!!game.advance_minor && <Link to={"/cabinet/finance?tab=personal&game=" + game.id}>Внесено по вашим записям · {game.advance_minor / 100} ₴</Link>}
      {game.program && <details><summary>Программа</summary><p>{game.program}</p></details>}
    </div>
  );
  const progress = (
    <div className="lobby-progress">
      <div>
        <span>{turnout(game)}</span>
        <b>{countLabel(game)}</b>
      </div>
      {(game.target_players || !game.flexible_capacity) && <progress aria-label="Сколько игроков собралось"
        max={game.target_players || game.max_players} value={base.length} />}
    </div>
  );
  const tabs = (
    <div className="prep-row lobby-tabs">
      {(["confirmed", "reserve"] as const).map((s) => (
        <button
          key={s}
          aria-pressed={currentSide === s}
          onClick={() => {
            setSide(s);
            select("");
          }}
        >
          {s === "confirmed" ? "Основа · " + base.length : "Резерв · " + reserve.length}
        </button>
      ))}
    </div>
  );
  const primaryShare = (
    <button className="main-action" onClick={share}>
      <Share />
      Пригласить игроков
    </button>
  );
  const personalAction = mine ? (
    route ? (
      <button className="main-action" onClick={goRoute}>
        <Navigation />
        Проложить маршрут
      </button>
    ) : null
  ) : (
    open && (
      <button className="main-action" disabled={loading} onClick={join}>
        <Check />
        {full ? "Встать в резерв" : "Записаться"}
      </button>
    )
  );
  const member = (p: GameParticipant, index: number) => {
    const profile = !p.is_masked && p.type === "player" && !!p.user_id;
    const content = (
      <>
        <b>{p.status === "reserve" ? (p.queue_number ?? "·") : index + 1}</b>
        <Avatar p={p} />
        <span>
          {p.display_name}
          {p.id === mine?.id && " · Вы"}
          {p.queue_number === null ? (
            <small>Ручной резерв</small>
          ) : (
            p.type !== "player" && <small>{p.type === "friend" ? "Друг" : "Гость"}</small>
          )}
        </span>
        {(manager || profile) && <ChevronRight />}
      </>
    );
    if (manager)
      return (
        <button className="lobby-member" key={p.id} onClick={() => select(p.id)}>
          {content}
        </button>
      );
    return profile ? (
      <Link key={p.id} className="lobby-member" to={"/cabinet/players/" + p.user_id}>
        {content}
      </Link>
    ) : (
      <div className="lobby-member" key={p.id}>
        {content}
      </div>
    );
  };
  function content() {
    if (target)
      return (
        <>
          {header(game.title, "Управление составом")}
          {tabs}
          <div className="lobby-person">
            <Avatar p={target} size={68} />
            <span>
              {target.display_name}
              <small>{placeLabel(target, base, reserve)}</small>
            </span>
            {!target.is_masked && target.type === "player" && target.user_id && (
              <Link to={"/cabinet/players/" + target.user_id} aria-label="Профиль игрока">
                <ChevronRight />
              </Link>
            )}
          </div>
          <button onClick={() => confirm(target.status === "confirmed" ? "reserve" : "confirmed")}>
            <ArrowLeftRight />
            {target.status === "confirmed" ? actionLabels.reserve : actionLabels.confirmed}
          </button>
          <button className="lobby-danger" onClick={() => confirm("removed")}>
            Убрать из состава
          </button>
          <button className="main-action" onClick={() => select("")}>
            К списку игроков
          </button>
        </>
      );
    if (list)
      return (
        <>
          {header(game.title, title)}
          {tabs}
          <div className="lobby-list" key={currentSide}>
            {entries.length ? (
              entries.map(member)
            ) : (
              <p>{currentSide === "reserve" ? "Резерв пока пуст" : "В основе пока никого нет"}</p>
            )}
          </div>
          {currentSide === "reserve" && !!entries.length && (
            <p>
              {manager && next
                ? "Следующий в очереди · " + next.display_name
                : manager && entries.every((p) => p.queue_number === null)
                  ? "Переход в основу вручную"
                  : "Свободное место займёт первый в очереди"}
            </p>
          )}
          {manager ? (
            <button className="main-action" onClick={() => setPanel("add")}>
              <Plus />
              Добавить участника
            </button>
          ) : (
            <button className="main-action" onClick={back}>
              К игре
            </button>
          )}
        </>
      );
    if (showPersonal)
      return (
        <>
          {header(
            mine ? (
              <span className="prep-check">
                <CircleCheck />
                {mineLabel}
              </span>
            ) : (
              status
            ),
            game.title,
          )}
          {info}
          {progress}
          <button className="lobby-open" onClick={openList}>
            <Users />
            Состав · {base.length}
            {reserve.length ? " + " + reserve.length : ""}
            <ChevronRight />
          </button>
          {personalAction}
          {open && mine && (
            <button className="arena-quiet" disabled={loading} onClick={leave}>
              Отменить запись
            </button>
          )}
          {!open && mine && <small>Запись закрыта</small>}
        </>
      );
    return (
      <>
        {header(status, game.title)}
        {info}
        {progress}
        {!!(base.length || reserve.length) && (
          <button className="lobby-faces" onClick={openList} aria-label="Показать состав">
            {base.slice(0, 6).map((p) => (
              <Avatar p={p} size={48} key={p.id} />
            ))}
            {base.length > 6 && <span>+{base.length - 6}</span>}
            {!base.length && <span>Резерв · {reserve.length}</span>}
            <ChevronRight />
          </button>
        )}
        {!!reserve.length && <small>В резерве · {reserve.length}</small>}
        {base.length || reserve.length || !open ? (
          <button className="main-action" onClick={openList}>
            Управлять составом
          </button>
        ) : (
          primaryShare
        )}
      </>
    );
  }
  return (
    <ArenaDialog label="Карточка игры" back={back}>
      <div
        className="arena-stage prep-stage lobby-stage"
        data-scene={useField ? "pitch" : scene}
        data-view={target ? "person" : list ? "list" : "home"}
      >
        <div className="arena-scene">
          {useField ? (
            <Gathering ids={base.map((p) => p.id)} />
          ) : (
            <LobbyArt
              scene={scene}
              label={target?.display_name || (scene === "player" && mine ? "Вы" : "")}
            />
          )}
        </div>
        <nav aria-label="Навигация по игре">
          <button aria-label="Назад" onClick={back}>
            <ChevronLeft />
          </button>
          {manager && (
            <button aria-label="Пригласить игроков по ссылке" onClick={share}>
              <Share />
            </button>
          )}
        </nav>
        <section
          className="arena-card prep-card lobby-card"
          key={target?.id || (list ? "roster" : showPersonal ? "personal" : "home")}
        >
          {!list && props.notice}
          {content()}
          {!target && !rosterOpen && props.arrange && (
            <button className="arena-quiet" onClick={props.arrange}>Расстановка</button>
          )}
          {!list && game.live_summary?.can_open && props.live}
          {props.error && <small role="alert">{props.error}</small>}
        </section>
      </div>
      <Presence>{panel === "menu" && (
        <ModalSheet open title={game.title} onClose={hide}>
          <div className="lv lobby-sheet lobby-menu">
            <p>
              {venue} · {date}
            </p>
            {manager && (
              <button
                onClick={() => {
                  hide();
                  setPersonal(!personal);
                  setRosterOpen(false);
                  select("");
                  setSide(undefined);
                }}
              >
                <Users />
                {personal ? "Управление игрой" : mine ? "Моя запись" : "Участвовать в игре"}
              </button>
            )}
            <button
              onClick={() => {
                hide();
                share();
              }}
            >
              <Share />
              {manager ? "Пригласить игроков" : "Поделиться игрой"}
            </button>
            {manager && (
              <button onClick={() => setPanel("add")}>
                <UserPlus />
                Добавить участника
              </button>
            )}
            {friends && (
              <button
                onClick={() => {
                  hide();
                  friends();
                }}
              >
                <Users />
                Мои друзья
              </button>
            )}
            {route && (
              <button onClick={goRoute}>
                <Navigation />
                Проложить маршрут
              </button>
            )}
            {game.club_id && (
              <Link className="btn" to={"/cabinet/clubs/" + game.club_id}>
                {game.club_name || "Клуб"}
              </Link>
            )}
            {game.live_summary?.can_create && props.live}
            {props.settings}
          </div>
        </ModalSheet>
      )}</Presence>
      <Presence>{manager && panel && panel !== "menu" && (
        <RosterEditor
          game={game}
          base={base}
          reserve={reserve}
          guestLimit={guestLimit}
          edit={panel}
          refresh={refresh}
          close={hide}
          done={() => {
            hide();
            select("");
          }}
        />
      )}</Presence>
      {props.children}
    </ArenaDialog>
  );
}
