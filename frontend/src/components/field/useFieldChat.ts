import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../api/client";
import { useGameData } from "../../hooks/useGameData";
import type { FieldEntry } from "../../types/community";
import { base } from "../community/shared";
import { chatInterval, demoChat, speechFor, type ChatPage, type Content, type Message } from "./chat";

export const chatPath = base + "/field-chat";

export function useFieldChat(city: string, rows: FieldEntry[], open: boolean, mode: "city" | "demo" | "off") {
  const query = new URLSearchParams({ city });
  rows.forEach((row) => query.append("keys", row.id));
  if (!open) query.set("preview", "true");
  const path = mode === "city" ? chatPath + "?" + query : null;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const page = await apiRequest<ChatPage>(path, { signal, cache: "no-store" });
      return { ...page, speech: speechFor(page, Date.now()) };
    },
    [path],
  );
  const feed = useGameData(path, chatInterval(open, rows.length), load);
  const [demo, setDemo] = useState<Message[]>(() => (mode === "demo" ? demoChat() : []));
  const [unreadCity, setUnread] = useState("");
  const seen = useRef<string>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState("");
  const [, tick] = useState(0);
  const latest = mode === "demo" ? demo : (feed.data?.items ?? []);
  const last = latest[latest.length - 1];

  const now = Date.now();
  const speech = (
    mode === "demo"
      ? last?.mine
        ? [{ ...last, until: last.at + 7000 }]
        : []
      : (feed.data?.speech ?? [])
  ).filter((m) => m.until > now);
  const next = Math.min(...speech.map((m) => m.until));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => tick((v) => v + 1), Math.max(0, next - Date.now()) + 5);
    return () => clearTimeout(timer);
  }, [next]);
  useEffect(() => {
    if (open || mode !== "city") {
      setUnread("");
      if (open && last) seen.current = last.id;
    } else if (last && !last.mine && last.id !== seen.current) setUnread(city);
  }, [open, last?.id, last?.mine, mode, city]);
  useEffect(() => {
    setError("");
  }, [open, city]);

  async function send(content: Content) {
    if (sending.current || mode === "off") return false;
    setError("");
    if (mode === "demo") {
      setDemo((items) => [
        ...items,
        { ...content, mine: true, id: String(items.length + 1), name: "Вы", at: Date.now() },
      ]);
      return true;
    }
    sending.current = true;
    setBusy(true);
    try {
      await apiRequest(chatPath, { method: "POST", body: JSON.stringify({ city, ...content }) });
      await feed.refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить сообщение");
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return {
    latest,
    speech,
    typing: open && (composing || busy),
    setComposing,
    busy,
    send,
    unread: unreadCity === city && !open,
    before: feed.data?.before,
    error,
    loading: feed.loading,
    failed: feed.error || feed.stale,
    retry: feed.refresh,
    reset: () => setDemo(demoChat()),
  };
}
