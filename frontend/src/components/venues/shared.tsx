import { useRef, useState } from "react";
import { apiRequest, resolveMediaUrl } from "../../api/client";
import { useToast } from "../ui/ToastContext";
import type { Detail, Hours } from "../../types/venues";
import "../football/football.css";
import "../community/community.css";
import "./venues.css";

export const days = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const money = (kopecks: number) =>
  (kopecks / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₴";
export function cash(input: FormDataEntryValue | null) {
  return Math.round(Number(input) * 100);
}
export function clock(at: number, zone: string) {
  return new Date(at).toLocaleTimeString("ru-RU", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
}
export function when(at: number, zone: string) {
  return new Date(at).toLocaleString("ru-RU", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function dateKey(at: number, zone: string) {
  return new Date(at).toLocaleDateString("sv-SE", { timeZone: zone });
}
export const shift = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00:00Z") + 86400000 * n).toISOString().slice(0, 10);
export const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const words = (f: FormData, k: string) =>
  text(f, k)
    .split(/[\n,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
export function schedule(h: Hours) {
  return (
    (h.days.length === 7 ? "Ежедневно" : h.days.map((i) => days[i]).join(", ")) +
    " · " +
    h.start +
    "–" +
    h.end
  );
}
export function Photos({ items }: { items: string[] }) {
  return items.length ? (
    <div className="vn-photos">
      {items.map((url) => (
        <img key={url} src={resolveMediaUrl(url)} alt="Фото площадки" loading="lazy" />
      ))}
    </div>
  ) : null;
}
export function useVenueActions(path: string, refresh: () => Promise<void>, query = "") {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const pending = useRef(new Map<string, string>());
  async function run<T = { id: string; ids: string[] }>(suffix: string, body: object) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const identity = JSON.stringify([path, suffix, query, body]);
    const key =
      pending.current.get(identity) ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    pending.current.set(identity, key);
    const preview = suffix === "/preview";
    try {
      const result = await apiRequest<T>(path + suffix + query, {
        method: "POST",
        body: JSON.stringify(preview ? body : { ...body, key }),
      });
      pending.current.delete(identity);
      if (!preview) {
        await refresh();
        toast("Сохранено");
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось выполнить запрос";
      setError(message);
      toast(message, "error");
      await refresh();
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return { busy, error, run, clearError: () => setError("") };
}
export type Run = ReturnType<typeof useVenueActions>["run"];
export interface Props {
  data: Detail;
  run: Run;
}
