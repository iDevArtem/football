import { useState, useId, type FormEvent } from "react";
import { Plus, Send } from "lucide-react";
import { apiRequest } from "../../api/client";
import { type ClubChat, type ClubChatsResponse } from "../../types/domain";
import { useTelegram } from "../../hooks/useTelegram";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useClubData } from "./useClubData";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";

export function ClubChats({ clubId }: { clubId: string }) {
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const chatIdPrefix = useId();
  const feed = useClubData<ClubChatsResponse>("/clubs/" + encodeURIComponent(clubId) + "/chats");
  const { data: chats, setData: setChats } = feed;
  const [linkChatModalOpen, setLinkChatModalOpen] = useState(false);
  const [selectedAvailableChatId, setSelectedAvailableChatId] = useState("");
  const [confirmUnlinkChat, setConfirmUnlinkChat] = useState<ClubChat | null>(
    null
  );
  const [busyChatId, setBusyChatId] = useState<number | null>(null);
  const [chatModalError, setChatModalError] = useState<string | null>(null);

  const openLinkChatModal = () => {
    setSelectedAvailableChatId(
      chats.available_chats[0] ? String(chats.available_chats[0].chat_id) : ""
    );
    setChatModalError(null);
    setLinkChatModalOpen(true);
  };

  const handleLinkChat = async (e: FormEvent) => {
    e.preventDefault();
    const chatId = Number(selectedAvailableChatId);
    if (!selectedAvailableChatId || !chats.available_chats.some(chat => chat.chat_id === chatId)) {
      setChatModalError("Выберите чат из списка");
      return;
    }

    setBusyChatId(chatId);
    setChatModalError(null);
    try {
      const linked = await apiRequest<ClubChat>(
        `/clubs/${encodeURIComponent(clubId)}/chats`,
        {
          method: "POST",
          body: JSON.stringify({ chat_id: chatId }),
        }
      );
      setChats((prev) => ({
        linked_chats: [...prev.linked_chats, linked],
        available_chats: prev.available_chats.filter((c) => c.chat_id !== chatId),
      }));
      setLinkChatModalOpen(false);
      hapticNotification("success");
      toast("Чат привязан");
    } catch (err: unknown) {
      hapticNotification("error");
      setChatModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось привязать чат"
      );
    } finally {
      setBusyChatId(null);
    }
  };

  const handleUnlinkChat = async () => {
    if (!confirmUnlinkChat) return;
    const chatId = confirmUnlinkChat.chat_id;
    setBusyChatId(chatId);
    setChatModalError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(clubId)}/chats/${chatId}`,
        { method: "DELETE" }
      );
      setChats((prev) => ({
        linked_chats: prev.linked_chats.filter((c) => c.chat_id !== chatId),
        available_chats: [
          ...prev.available_chats,
          { ...confirmUnlinkChat, club_id: null },
        ],
      }));
      setConfirmUnlinkChat(null);
      hapticNotification("success");
      toast("Чат отвязан");
    } catch (err: unknown) {
      hapticNotification("error");
      setChatModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось отвязать чат"
      );
    } finally {
      setBusyChatId(null);
    }
  };

  if (feed.error) return <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>;
  if (!chats || feed.loading) return <LoadingState>Загружаем чаты…</LoadingState>;
  return (
    <>
      <div className="panel cl-stack">
        <div className="cl-line cl-split cl-wrap">
          <h2>Чаты Telegram</h2>
          <button
            type="button"
            className="btn primary"
            onClick={openLinkChatModal}
          >
            <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>Привязать чат</span>
          </button>
        </div>
        <p className="muted cl-minor">
          Выбирайте эти группы при публикации игровых карточек. Состав и
          статус игры обновляются прямо в карточке.
        </p>

        {chats.linked_chats.length === 0 ? (
          <p className="cl-note">Нет привязанных групп.</p>
        ) : (
          chats.linked_chats.map((chat) => (
            <div key={chat.chat_id} className="cl-line cl-wrap cl-belt">
              <Send
                size={24}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <div className="cl-fill cl-stack-sm">
                <strong className="cl-headline">
                  {chat.title || `Чат ${chat.chat_id}`}
                </strong>
                <span className="muted cl-minor">
                  {chat.is_active ? "Бот подключён" : "Чат недоступен"}
                </span>
              </div>
              <button
                type="button"
                className="btn secondary"
                disabled={busyChatId === chat.chat_id}
                onClick={() => {
                  setChatModalError(null);
                  setConfirmUnlinkChat(chat);
                }}
              >
                Отвязать
              </button>
            </div>
          ))
        )}
      </div>
      <ModalSheet
        className="games-sheet club-sheet"
        open={linkChatModalOpen}
        onClose={() => {
          if (busyChatId === null) setLinkChatModalOpen(false);
        }}
        title="Привязать чат"
      >
        <form onSubmit={handleLinkChat}>
          <p className="muted">
            Добавьте бота в группу Telegram. Затем выберите чат, в котором он уже
            есть.
          </p>

          {chats.available_chats.length > 0 ? (
            <label className="cl-field" htmlFor={`${chatIdPrefix}-select`}>
              <span>Группа Telegram</span>
              <select
                id={`${chatIdPrefix}-select`}
                name="chat_id"
                value={selectedAvailableChatId}
                onChange={(e) => setSelectedAvailableChatId(e.target.value)}
                disabled={busyChatId !== null}
              >
                {chats.available_chats.map((c) => (
                  <option key={c.chat_id} value={String(c.chat_id)}>
                    {c.title || `Чат ${c.chat_id}`}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="cl-note">
              Нет свободных чатов с вашим участием. Добавьте бота в нужную группу
              Telegram и обновите список.
            </p>
          )}

          {chatModalError ? (
            <p className="red" role="alert">
              {chatModalError}
            </p>
          ) : null}

          <div className="cl-actions">
            {chats.available_chats.length > 0 ? (
              <>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={busyChatId !== null}
                >
                  <Send
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>
                    {busyChatId !== null ? "Привязываем..." : "Привязать"}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busyChatId !== null}
                  onClick={() => setLinkChatModalOpen(false)}
                >
                  Отмена
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn primary"
                onClick={() => setLinkChatModalOpen(false)}
              >
                Понятно
              </button>
            )}
          </div>
        </form>
      </ModalSheet>

      {/* Unlink Chat Confirmation Modal */}
      <ModalSheet
        className="games-sheet club-sheet"
        open={Boolean(confirmUnlinkChat)}
        onClose={() => {
          if (busyChatId === null) setConfirmUnlinkChat(null);
        }}
        title="Отвязать чат?"
      >
        {confirmUnlinkChat ? (
          <div className="cl-stack">
            <p className="muted cl-peel">
              В группе «{confirmUnlinkChat.title || confirmUnlinkChat.chat_id}»
              больше нельзя будет публиковать карточки через клуб.
            </p>
            {chatModalError ? (
              <p className="red" role="alert">
                {chatModalError}
              </p>
            ) : null}
            <div className="cl-actions">
              <button
                type="button"
                className="btn danger"
                disabled={busyChatId === confirmUnlinkChat.chat_id}
                onClick={() => void handleUnlinkChat()}
              >
                {busyChatId === confirmUnlinkChat.chat_id
                  ? "Отвязываем..."
                  : "Отвязать"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busyChatId === confirmUnlinkChat.chat_id}
                onClick={() => setConfirmUnlinkChat(null)}
              >
                Назад
              </button>
            </div>
          </div>
        ) : null}
      </ModalSheet>
    </>
  );
}
