import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Copy, GraduationCap, Pencil } from "lucide-react";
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

  const hasUnverifiedEmail = Boolean(user.email && !user.email_verified);
  const name = user.display_name || user.first_name || user.username || "Игрок";

  return (
    <ProfileFrame back="/cabinet/profile">
      <section className="pf-layout ac-layout" aria-label="Настройки аккаунта">
        <Identity
          name={name}
          avatar={user.avatar_url}
          city={user.city}
          position={user.player_profile?.primary_position}
          actions={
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
          {activeTab === "coach" ? (
            <button className="pf-inline ac-back" onClick={() => handleSelectTab("account")}>
              <ArrowLeft size={17} />
              Настройки аккаунта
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
                  <button onClick={() => handleSelectTab("coach")}>
                    <GraduationCap size={20} />
                    Данные тренера
                  </button>
                </div>
                <AccessSettings user={user} config={config} openTelegram={openTelegram} />
              </>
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
