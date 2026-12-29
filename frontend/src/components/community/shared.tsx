import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../../api/client";
import { useToast } from "../ui/ToastContext";
import type { Offer } from "../../types/community";
import { levels } from "../../types/football";
import "../football/football.css";
import "./community.css";

export const intents: Record<string, string> = {
  players: "Игроки",
  keeper: "Вратарь",
  play: "Сыграть в футбол",
  team: "Команда",
  organize: "Организовать игру",
  practice: "Тренировка",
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
  unanswered: "Без ответа",
  accepted: "Отклик принят",
  rejected: "Предложение отклонено",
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
export { local } from "../../utils/localTime";
export function val(f: FormData, k: string) {
  return String(f.get(k) ?? "").trim();
}
export function stamp(f: FormData, k: string) {
  return new Date(val(f, k)).getTime();
}
export const base = "/community";
export type Run = (path: string, body?: object, method?: "POST" | "DELETE" | "PUT" | "PATCH") => Promise<boolean>;
interface ActionResult {
  id?: string;
  game?: string;
  notice?: string;
  status?: string;
  created?: string[];
  club?: string;
  accepted?: boolean;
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
      const contact = path === "/contacts" && "kind" in body ? body.kind : undefined;
      toast(
        r.notice || (path === "/me/looking-for-game" && r.id && "Поиск игры включён") ||
          (path === "/me" && (method === "PATCH" ? "Настройки сохранены" : "Карточка сохранена")) ||
          (contact === "friend" && "Запрос в друзья отправлен") ||
          (contact === "follow" && "Вы подписались на игрока") ||
          ((contact === "game" || contact === "club") && "Приглашение отправлено") ||
          (path.startsWith("/contacts/") && r.accepted && "Теперь вы друзья") ||
          (path.startsWith("/contacts/") && r.club && "Вы вступили в клуб") ||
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
      toast(e instanceof Error ? e.message : "Попробуйте ещё раз", "error");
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
export function Safety({
  run,
  target,
}: {
  run: Run;
  target: { user?: string; entry?: string; reply?: string; message?: string };
}) {
  return (
    <details className="cm-safety" open={target.message ? true : undefined}>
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
export function GameLink({ id }: { id: string }) {
  return <Link to={"/cabinet/games/" + id}>Открыть игру</Link>;
}
