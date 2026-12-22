import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../../api/client";
import { useToast } from "../ui/ToastContext";
import type { Me, Offer } from "../../types/community";
import { levels } from "../../types/football";
import "../football/football.css";
import "./community.css";

export const intents: Record<string, string> = {
  players: "Игроки",
  keeper: "Вратарь",
  play: "Сыграть в футбол",
  team: "Команда",
  organize: "Организовать игру",
  practice: "Совместная практика",
  help: "Помощь на поле",
};
export const positions: Record<string, string> = {
  GK: "Вратарь",
  DEF: "Защита",
  MID: "Полузащита",
  FWD: "Нападение",
};
export const states: Record<string, string> = {
  pending: "Ждёт ответа",
  accepted: "Отклик принят",
  rejected: "Отклик отклонён",
  joined: "Запись подтверждена",
  joining: "Подтверждаем",
  withdrawn: "Отозван",
  open: "Идёт набор",
  filled: "Набор завершён",
  cancelled: "Отменён",
  hidden: "Скрыт",
  expired: "Срок вышел",
};
export function date(t: number | string) {
  return new Date(t).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function local(t?: number) {
  if (!t) return "";
  return new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function val(f: FormData, k: string) {
  return String(f.get(k) ?? "").trim();
}
export function stamp(f: FormData, k: string) {
  return new Date(val(f, k)).getTime();
}
export const base = "/community";
export type Run = (path: string, body?: object, method?: "POST" | "DELETE" | "PUT") => Promise<boolean>;
interface ActionResult {
  id?: string;
  game?: string;
  notice?: string;
  status?: string;
  created?: string[];
}
export function useActions(refresh: () => Promise<void>, onSuccess?: (path: string, result: ActionResult) => void | Promise<void>) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run: Run = async (path, body = {}, method = "POST") => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      const r = await apiRequest<ActionResult>(base + path, {
        method,
        body: method === "DELETE" ? undefined : JSON.stringify(body),
      });
      toast(
        r.notice ||
          (r.created
            ? "Создано игр · " + r.created.length
            : r.status === "reserve"
              ? "Вы в резерве"
              : r.status === "confirmed"
                ? "Вы в составе"
                : "Готово"),
      );
      await onSuccess?.(path, r);
      await refresh();
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : "Попробуйте ещё раз");
      await refresh();
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { run, busy };
}
export function Pick({
  title,
  name,
  items,
  initial,
  empty = "Все",
  required = false,
}: {
  title: string;
  name: string;
  items: Record<string, string>;
  initial?: string;
  empty?: string;
  required?: boolean;
}) {
  return (
    <label>
      {title}
      <select name={name} required={required} defaultValue={initial ?? ""}>
        <option value="">{empty}</option>
        {Object.entries(items).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
}
export function ClubOptions({ me }: { me: Me }) {
  return (
    <>
      {me.clubs.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </>
  );
}
export function Filters({ me, calls, submit }: { me: Me; calls: boolean; submit: (v: string) => void }) {
  const [error, setError] = useState("");
  return (
    <details className="fb-panel">
      <summary>Фильтры</summary>
      <form
        className="fb"
        onReset={() => {
          setError("");
          submit("");
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const params = new URLSearchParams();
          for (const k of ["city", "area", "position", "level", "club", "budget", "following"])
            if (val(f, k)) params.set(k, val(f, k));
          if ((val(f, "start") || val(f, "end")) && !(stamp(f, "start") < stamp(f, "end"))) {
            setError("Укажите начало и конец интервала по порядку.");
            return;
          }
          setError("");
          if (val(f, "start") && val(f, "end")) {
            params.set("start", String(stamp(f, "start")));
            params.set("end", String(stamp(f, "end")));
          }
          submit(params.toString());
        }}
      >
        <div className="fb-inputs">
          <label>
            Город
            <input name="city" />
          </label>
          <label>
            Район
            <input name="area" />
          </label>
        </div>
        <div className="fb-inputs">
          <Pick title="Позиция" name="position" items={positions} />
          <Pick title="Уровень" name="level" items={levels} />
        </div>
        <label>
          Клуб
          <select name="club">
            <option value="">Все</option>
            <ClubOptions me={me} />
          </select>
        </label>
        <label>
          {calls ? "Начало интервала" : "Свободен с"}
          <input type="datetime-local" name="start" />
        </label>
        <label>
          До
          <input type="datetime-local" name="end" />
        </label>
        {error && <p role="alert">{error}</p>}
        {calls && (
          <>
            <label>
              Бюджет до, ₴<input type="number" min={0} name="budget" placeholder="0 — бесплатно" />
            </label>
            <label className="fb-check">
              <input name="following" type="checkbox" value="true" />
              Только мои подписки
            </label>
          </>
        )}
        <div className="cm-row">
          <button className="btn primary">Найти</button>
          <button className="btn secondary" type="reset">
            Сбросить
          </button>
        </div>
      </form>
    </details>
  );
}
export function Safety({
  run,
  target,
}: {
  run: Run;
  target: { user?: string; call?: string; reply?: string };
}) {
  return (
    <details className="cm-safety">
      <summary>Жалоба и блокировка</summary>
      <form
        className="fb"
        onSubmit={(e) => {
          e.preventDefault();
          void run("/safety", { ...target, reason: val(new FormData(e.currentTarget), "reason") });
        }}
      >
        <small>Контакт прекратится в обе стороны. Заявителя видит только модератор.</small>
        <label>
          Причина жалобы
          <input name="reason" maxLength={350} required pattern=".*\S.*" />
        </label>
        <button className="btn secondary">Пожаловаться и заблокировать</button>
        <button type="button" className="btn ghost" onClick={() => void run("/safety", target)}>
          Только заблокировать
        </button>
      </form>
    </details>
  );
}
export function GameOffer({ game, path, run }: { game: Offer; path: string; run: Run }) {
  return (
    <div className="fb cm-offer">
      <b>{game.title}</b>
      <span>
        {date(game.start)} · {game.duration} мин · {game.capacity} мест
      </span>
      {game.area && <span>{game.area}</span>}
      <p>
        {game.rate ? "Аренда поля · " + game.rate + " ₴/ч" : "Без аренды"}
        {game.price > 0 ? " · Цена " + game.price + " ₴" : ""}
      </p>
      {!!game.rate && <small>Сумма на человека зависит от итогового состава и времени.</small>}
      <button
        className="fb-action"
        onClick={() => void run(path, { version: game.version, reserve: game.reserve })}
      >
        {game.reserve ? "Мест нет · встать в резерв" : "Подтвердить запись"}
      </button>
    </div>
  );
}
export function PageList({
  children,
  count,
  offset,
  set,
}: {
  children: ReactNode;
  count: number;
  offset: number;
  set: (n: number) => void;
}) {
  return (
    <>
      {!count && <p>Пока ничего нет.</p>}
      {children}
      <div className="cm-row">
        {offset > 0 && (
          <button className="btn secondary" onClick={() => set(offset - 30)}>
            Назад
          </button>
        )}
        {count > 30 && (
          <button className="btn secondary" onClick={() => set(offset + 30)}>
            Дальше
          </button>
        )}
      </div>
    </>
  );
}
export function GameLink({ id }: { id: string }) {
  return <Link to={"/cabinet/games/" + id}>Открыть игру</Link>;
}
