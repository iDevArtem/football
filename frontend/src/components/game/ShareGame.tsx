import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Copy, Globe, Send } from "lucide-react";
import { apiRequest } from "../../api/client";
import { useTelegram } from "../../hooks/useTelegram";
import type { FieldLimits, GameSummary } from "../../types/domain";
import { copyToClipboard } from "../../utils/clipboard";
import { formatMatchWhen } from "../../utils/dates";
import { shareOrOpenTelegram } from "../../utils/pwa";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { RecruitGame } from "./Recruitment";
import { canRegister, canManageActiveGame, gathering, invitationPath, publicationTargets } from "./lobby";

export function useGameShare(game: GameSummary | undefined, botUsername: string) {
  const { isTma, switchInlineQuery, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const shareUrl = game && typeof window !== "undefined" ? window.location.origin + invitationPath(game) : "";

  const [manualQuery, setManualQuery] = useState(false);
  const query = game && botUsername ? "@" + botUsername.replace(/^@+/, "") + " game_" + game.id : "";

  async function copy() {
    if (!shareUrl) return false;
    const ok = await copyToClipboard(shareUrl);
    hapticNotification(ok ? "success" : "error");
    if (ok) toast("Ссылка скопирована");
    else toast("Не удалось скопировать ссылку", "error");
    return ok;
  }

  async function invite() {
    if (!game) return;
    if (isTma && switchInlineQuery(`game_${game.id}`, ["groups", "users"])) {
      return;
    }
    if (canManageActiveGame(game) && query) {
      const ok = await copyToClipboard(query);
      setManualQuery(!ok);
      if (ok) toast("Вставьте в группу Telegram и выберите карточку игры");
      return;
    }
    const text = game.title || "Приглашение на игру";
    const tgShareUrl = `https://t.me/share/url?url=${encodeURIComponent(
      shareUrl,
    )}&text=${encodeURIComponent(text)}`;
    const outcome = await shareOrOpenTelegram({
      title: text,
      text,
      url: shareUrl,
      tgShareUrl,
      isTma,
      copyToClipboard,
    });
    if (outcome === "copied") {
      hapticNotification("success");
      toast("Ссылка скопирована");
    }
  }

  return { copy, invite, shareUrl, isTma, query, manualQuery };
}

export function ShareGame({
  game,
  limits,
  share,
  expanded,
  onExpand,
  onClose,
  onRefresh,
}: {
  game: GameSummary;
  limits?: FieldLimits;
  share: ReturnType<typeof useGameShare>;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { id: gameId, is_public: isPublic } = game;
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const when = formatMatchWhen(game.start_at, game.duration_minutes);
  const publish = canManageActiveGame(game) && expanded;
  const linked = game.linked_chats;
  const published = new Set(linked.map(c => c.chat_id));
  const inline = canManageActiveGame(game) && share.query;
  const [manual, setManual] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [chats, setChats] = useState<{ chat_id: number; title: string }[] | null>(null);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [selectedChats, setSelectedChats] = useState<number[]>([]);

  useEffect(() => {
    if (!publish || !limits || chats) return;
    let cancelled = false;
    setChatsError(null);
    setModalError(null);

    apiRequest<{ chat_id: number; title: string }[]>("/admin/chats")
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setChats(list);
        setSelectedChats(publicationTargets(
          list.map(c => c.chat_id).filter(id => !linked.some(chat => chat.chat_id === id)),
          limits.max_publish_chats,
        ));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setChatsError(err instanceof Error ? err.message : "Не удалось загрузить список групп");
      });

    return () => {
      cancelled = true;
    };
  }, [publish, limits, attempt, chats, linked]);

  const handleTogglePublic = async () => {
    if (!publish || loading) return;
    setLoading(true);
    setModalError(null);
    try {
      await apiRequest(`/admin/games/${gameId}`, {
        method: "PATCH",
        body: JSON.stringify({ is_public: !isPublic }),
      });
      hapticNotification("success");
      toast(!isPublic ? "Игра открыта в афише" : "Игра скрыта из афиши");
      await onRefresh();
    } catch (err: unknown) {
      hapticNotification("error");
      setModalError(err instanceof Error ? err.message : "Не удалось изменить видимость игры");
    } finally {
      setLoading(false);
    }
  };

  const handlePublishChats = async (moveChatId?: number) => {
    const targets = moveChatId === undefined ? selectedChats : [moveChatId];
    if (!publish || loading) return;
    if (!limits || !targets.length || targets.length > limits.max_publish_chats) return;
    setLoading(true);
    setModalError(null);
    try {
      const result = await apiRequest<{ failed_chat_ids: number[] }>(`/admin/games/${gameId}/publish`, {
        method: "POST",
        body: JSON.stringify({ chat_ids: targets }),
      });
      if (result.failed_chat_ids.length) {
        setSelectedChats(publicationTargets(selectedChats, limits.max_publish_chats, result.failed_chat_ids));
        setModalError("Часть групп не получила карточку. Для повтора выбраны только эти группы.");
        hapticNotification("error");
      } else {
        hapticNotification("success");
        toast(moveChatId === undefined ? "Карточка отправлена в Telegram" : "Карточка перенесена вниз");
        onClose();
      }
      await onRefresh();
    } catch (err: unknown) {
      hapticNotification("error");
      setModalError(err instanceof Error ? err.message : "Не удалось опубликовать игру в выбранные группы");
    } finally {
      setLoading(false);
    }
  };

  const Arrow = publish ? ChevronUp : ChevronDown;
  return (
    <ModalSheet open title={gathering(game) ? "Поделиться кличем" : "Поделиться игрой"} onClose={() => !loading && onClose()}>
      <p className="muted">
        {game.title} · {when.dayLabel} · {when.time}
      </p>
      {canManageActiveGame(game) && (
        <button
          className="btn primary"
          aria-expanded={publish}
          disabled={loading}
          onClick={() => onExpand(!publish)}
        >
          <Arrow size={18} aria-hidden="true" /> Группы и афиша
        </button>
      )}
      {publish && (
        <>
          <button className="btn ghost" disabled={loading} onClick={handleTogglePublic}>
            <Globe size={18} aria-hidden="true" />
            {isPublic ? "Скрыть из афиши" : "Показать в афише"}
          </button>
          {modalError && <ErrorState>{modalError}</ErrorState>}
          <div className="stack">
            <h3>Клич в группах с ботом</h3>
            {!limits ? (
              <p>Для публикации нужны настройки игры.</p>
            ) : chatsError ? (
              <ErrorState retry={() => setAttempt((n) => n + 1)}>{chatsError}</ErrorState>
            ) : !chats ? (
              <LoadingState>Загружаем доступные чаты…</LoadingState>
            ) : chats.length === 0 ? (
              <div className="quiet">
                Нет подключённых групп с ботом. Отправьте приглашение через Telegram или скопируйте ссылку.
              </div>
            ) : (
              <>
                <small>Бот пишет под карточкой, кто записался или вышел, и удаляет прошлый ответ.</small>
                {chats.length > limits.max_publish_chats && (
                  <p className="quiet">Можно выбрать до {limits.max_publish_chats} чатов за раз.</p>
                )}
                <div className="brief stack share-groups">
                  {chats.map((chat) => {
                    if (published.has(chat.chat_id)) {
                      return (
                        <div key={chat.chat_id} className="row">
                          <span>{chat.title}</span>
                          <button className="btn secondary" disabled={loading}
                            aria-label={"Переместить карточку вниз · " + chat.title}
                            onClick={() => handlePublishChats(chat.chat_id)}>
                            ↓ Вниз
                          </button>
                        </div>
                      );
                    }
                    const checked = selectedChats.includes(chat.chat_id);
                    return (
                      <label key={chat.chat_id} className="row">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={loading || (!checked && selectedChats.length >= limits.max_publish_chats)}
                          onChange={() => {
                            setSelectedChats((prev) =>
                              checked ? prev.filter((id) => id !== chat.chat_id) : [...prev, chat.chat_id],
                            );
                          }}
                        />
                        <span>{chat.title}</span>
                      </label>
                    );
                  })}
                </div>

                {chats.some(chat => !published.has(chat.chat_id)) && <button
                  type="button"
                  className="btn primary"
                  disabled={
                    loading || selectedChats.length === 0 || selectedChats.length > limits.max_publish_chats
                  }
                  onClick={() => handlePublishChats()}
                >
                  <Send size={18} aria-hidden="true" />
                  {loading ? "Подождите…" : "Опубликовать · " + selectedChats.length}
                </button>}
              </>
            )}
          </div>
        </>
      )}
      <button
        className="btn secondary"
        disabled={loading}
        onClick={async () => setManual(!(await share.copy()))}
      >
        <Copy size={18} aria-hidden="true" /> Скопировать ссылку
      </button>
      {manual && (
        <input
          readOnly
          aria-label="Ссылка на игру"
          value={share.shareUrl}
          onFocus={(e) => e.target.select()}
        />
      )}
      <button className="btn secondary" disabled={loading} onClick={share.invite}>
        <Send size={18} aria-hidden="true" />
        {inline
          ? (share.isTma ? "Выбрать другой чат Telegram" : "Клич в другой чат Telegram")
          : "Отправить в Telegram"}
      </button>
      {inline && <>
        {share.manualQuery && <input readOnly aria-label="Клич для Telegram" value={share.query}
          onFocus={(e) => e.target.select()} />}
        <small>{share.isTma && !share.manualQuery ? "Выберите группу и карточку встречи." :
          "Скопируйте команду кнопкой выше, вставьте в чат и выберите карточку."} Состав обновляется. Имена видны с разрешения игроков. Для ответов и переноса вниз выберите группу с ботом.</small>
      </>}
      {game.can_manage && canRegister(game) && (isPublic || game.club_id
        ? <RecruitGame key={String(isPublic)} id={gameId} city={isPublic} disabled={loading} />
        : <small>Чтобы дать клич на поле города, откройте игру в разделе «Группы и афиша».</small>)}
    </ModalSheet>
  );
}
