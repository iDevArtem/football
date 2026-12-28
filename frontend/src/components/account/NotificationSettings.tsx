import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Dumbbell, MapPin, Megaphone, RefreshCw, Send } from "lucide-react";
import { apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { formatAuthError as getErrorMessage } from "../../utils/authErrors";
import { useToast } from "../ui/ToastContext";
import type { User } from "../../types/domain";
import { isStandalonePwa, openTelegramLink } from "../../utils/pwa";

export function NotificationSettings({
  user,
  bot,
  openTelegram,
}: {
  user: User;
  bot: string;
  openTelegram: () => void;
}) {
  const { refreshUser } = useAuth();
  const { isTma, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [notifyDmGames, setNotifyDmGames] = useState(user?.notify_dm_games ?? true);
  const [savingNotify, setSavingNotify] = useState(false);
  const [checkingRefresh, setCheckingRefresh] = useState(false);

  useEffect(() => {
    setNotifyDmGames(user?.notify_dm_games ?? true);
  }, [user?.notify_dm_games]);

  const handleRefreshLinkStatus = async () => {
    setCheckingRefresh(true);
    try {
      await refreshUser();
    } finally {
      setCheckingRefresh(false);
    }
  };

  const handleToggleNotify = async () => {
    const nextValue = !notifyDmGames;
    setNotifyDmGames(nextValue);
    setSavingNotify(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({ notify_dm_games: nextValue }),
      });
      setNotifyDmGames(updated.notify_dm_games);
      await refreshUser();
      hapticNotification("success");
      toast(nextValue ? "Уведомления включены" : "Уведомления выключены");
    } catch (err: unknown) {
      setNotifyDmGames(!nextValue);
      hapticNotification("error");
      toast(getErrorMessage(err, "Не удалось обновить настройки уведомлений"), "error");
    } finally {
      setSavingNotify(false);
    }
  };

  return (
    <>
      <h2>Уведомления</h2>
      <section className="ac-telegram">
        <div className="ac-label">
          <span className="pf-icon">
            <Send size={21} />
          </span>
          <span>
            Telegram
            <small>
              {user.providers.telegram
                ? user.bot_started
                  ? user.telegram_username
                    ? "@" + user.telegram_username
                    : "Бот подключён"
                  : "Для сообщений запустите бота командой /start"
                : "Подключите аккаунт для личных сообщений от бота"}
            </small>
          </span>
        </div>
        {user.providers.telegram && user.bot_started ? (
          <button
            className="ac-switch"
            role="switch"
            aria-checked={notifyDmGames}
            disabled={savingNotify}
            onClick={handleToggleNotify}
          >
            <span>
              Игры клубов<small>Карточки игр в личных сообщениях</small>
            </span>
            <i />
          </button>
        ) : user.providers.telegram ? (
          <div className="ac-actions">
            {bot && (
              <a
                href={`https://t.me/${bot}`}
                target="_blank"
                rel="noreferrer"
                className="games-action"
                onClick={(e) => {
                  if (isStandalonePwa() || isTma) {
                    e.preventDefault();
                    openTelegramLink(`https://t.me/${bot}`);
                  }
                }}
              >
                Запустить бота
              </a>
            )}
            <button className="games-secondary" disabled={checkingRefresh} onClick={handleRefreshLinkStatus}>
              <RefreshCw size={16} />
              {checkingRefresh ? "Проверяем…" : "Проверить"}
            </button>
          </div>
        ) : (
          <button className="games-action" onClick={openTelegram}>
            Привязать Telegram
          </button>
        )}
      </section>
      <h3>Другие уведомления</h3>
      <div className="pf-links">
        <Link to="/cabinet/community?tab=settings&alerts=1" state={{ fromCommunity: true }}>
          <Megaphone size={21} />
          <span>
            Кличи и приглашения<small>Сводка по городу, позиции и времени</small>
          </span>
          <ChevronRight size={18} />
        </Link>
        <Link to="/training?tab=mine&alerts=1">
          <Dumbbell size={21} />
          <span>
            Услуги<small>Изменения заказов и напоминания о записях</small>
          </span>
          <ChevronRight size={18} />
        </Link>
        <Link to="/venues?list=mine&city=">
          <MapPin size={21} />
          <span>
            Брони полей<small>Настраиваются на каждой площадке</small>
          </span>
          <ChevronRight size={18} />
        </Link>
      </div>
    </>
  );
}
