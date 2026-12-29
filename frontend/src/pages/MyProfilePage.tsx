import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Bell, Copy, ExternalLink, BriefcaseBusiness, GraduationCap, Pencil, MapPin, CalendarDays, Wallet, ClipboardCheck } from "lucide-react";
import { workDestinations } from "../components/home/navigation";
import { ProfileFrame, Identity } from "../components/football/ProfileFrame";
import { sections, type AccountTab } from "../components/account/settings";
import { CoachSettings } from "../components/account/CoachSettings";
import { OrganizerSettings } from "../components/account/OrganizerSettings";
import { AccessSettings } from "../components/account/AccessSettings";
import { NotificationSettings } from "../components/account/NotificationSettings";
import { TelegramLink } from "../components/account/TelegramLink";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { copyToClipboard } from "../utils/clipboard";
import "../components/account/account.css";

export function MyProfilePage({ activeTab }: { activeTab: AccountTab }) {
  const { user } = useAuth();
  const config = useAppConfig();
  const { limits, loaded: configLoaded, retry } = config;
  const bot = config.bot_username.trim().replace(/^@+/, "");
  const [telegramOpen, setTelegramOpen] = useState(false);
  const openTelegram = () => setTelegramOpen(true);
  const [idOpen, setIdOpen] = useState(false);
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const handleSelectTab = (nextTab: AccountTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", nextTab);
    setSearchParams(nextParams, { replace: true });
  };

  if (!user) return null;

  const work = activeTab === "work" || activeTab === "coach";
  const hasUnverifiedEmail = Boolean(user.email && !user.email_verified);
  const name = user.display_name || user.first_name || user.username || "Игрок";

  return (
    <ProfileFrame work={work} back="/cabinet/profile">
      <section className="pf-layout ac-layout" aria-label="Настройки аккаунта">
        <Identity
          name={name}
          avatar={user.avatar_url}
          city={user.city}
          position={work ? undefined : user.player_profile?.primary_position}
          actions={!work &&
            <button
              className="pf-icon ac-id"
              aria-label="ID для организатора"
              title="ID для организатора"
              aria-haspopup="dialog"
              onClick={() => setIdOpen(true)}
            >
              ID
            </button>
          }
        />
        <div className="pf-panel">
          {work ? (
            <button className="pf-inline ac-back" onClick={() => handleSelectTab(activeTab === "coach" ? "work" : "account")}>
              <ArrowLeft size={17} />
              {activeTab === "coach" ? "Рабочие разделы" : "Настройки аккаунта"}
            </button>
          ) : (
            <nav aria-label="Настройки аккаунта" className="games-tabs">
              {sections.map(([key, title]) => (
                <button key={key} aria-pressed={activeTab === key} onClick={() => handleSelectTab(key)}>
                  {title}
                  {key === "account" && hasUnverifiedEmail && <i title="Почта не подтверждена" />}
                </button>
              ))}
            </nav>
          )}
          <div className="pf-scroll" key={activeTab} tabIndex={0}>
            {activeTab === "account" && (
              <>
                <div className="ac-quick">
                  <Link to="/cabinet/profile/edit">
                    <Pencil size={17} />
                    Изменить профиль
                  </Link>
                  <button aria-label="Рабочие разделы" title="Рабочие разделы" onClick={() => handleSelectTab("work")}>
                    <BriefcaseBusiness size={18} />
                  </button>
                </div>
                <AccessSettings user={user} config={config} openTelegram={openTelegram} />
              </>
            )}
            {activeTab === "work" && (
              <nav className="pf-links ac-work" aria-label="Рабочие разделы">
                <h2>Тренеры и специалисты</h2>
                {config.workspaces?.coach && (
                  <a href={config.workspaces.coach} target="_blank" rel="noopener noreferrer">
                    <ExternalLink />Открыть приложение тренера
                  </a>
                )}
                <Link to="/cabinet/profile?tab=coach"><GraduationCap />Карточка тренера</Link>
                <Link to="/training?tab=studio"><BriefcaseBusiness />Профиль и услуги</Link>
                <Link to={workDestinations.orders[0]}><CalendarDays />Занятия и заказы клиентов</Link>
                {user.is_super_admin && <Link to="/training?tab=admin"><ClipboardCheck />Проверки и споры</Link>}
                <h2>Площадки</h2>
                {config.workspaces?.venue && (
                  <a href={config.workspaces.venue} target="_blank" rel="noopener noreferrer">
                    <ExternalLink />Открыть приложение площадок
                  </a>
                )}
                <Link to={workDestinations.venues[0]}><MapPin />Управление объектами</Link>
                <h2>Клиенты</h2>
                <Link to={workDestinations.inbox[0]}><Bell />Входящие заявки</Link>
                <Link to={workDestinations.finance[0]}><Wallet />Расчёты с клиентами</Link>
              </nav>
            )}
            {activeTab === "notifications" && (
              <NotificationSettings user={user} bot={bot} openTelegram={openTelegram} />
            )}
            {(activeTab === "personal" || activeTab === "location" || activeTab === "coach") &&
              (!limits ? (
                !configLoaded ? (
                  <LoadingState>Загружаем настройки…</LoadingState>
                ) : (
                  <ErrorState retry={retry}>Настройки недоступны.</ErrorState>
                )
              ) : activeTab === "coach" ? (
                <CoachSettings limits={limits} />
              ) : (
                <OrganizerSettings
                  payment={activeTab === "personal"}
                  city={user.city || ""}
                  limits={limits}
                />
              ))}
          </div>
        </div>
      </section>
      <TelegramLink open={telegramOpen} setOpen={setTelegramOpen} bot={bot} />
      <ModalSheet
        open={idOpen}
        title="ID для организатора"
        className="games-sheet pf-sheet"
        onClose={() => setIdOpen(false)}
      >
        <p>По этому ID организатор может добавить вас в игру или назначить ведущим LIVE.</p>
        <code className="ac-code">{user.id}</code>
        <button
          className="games-action"
          onClick={async () => {
            const copied = await copyToClipboard(user.id);
            toast(copied ? "ID скопирован" : "Выделите ID и скопируйте вручную");
          }}
        >
          <Copy size={18} />
          Скопировать ID
        </button>
      </ModalSheet>
    </ProfileFrame>
  );
}
