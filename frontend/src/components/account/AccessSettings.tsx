import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Globe, KeyRound, LogOut, Mail, Send, Unlink, type LucideIcon } from "lucide-react";
import type { useAppConfig } from "../../hooks/useAppConfig";
import { appVersion } from "../../pwa/registerPwa";
import { AccountCity } from "./AccountCity";
import { CredentialSheet } from "./CredentialSheet";
import type { CredentialMode } from "./credentials";
import { GoogleLink } from "./GoogleLink";
import { Pilot } from "./Pilot";
import { loginOptions } from "./settings";
import { ApiError, apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { formatAuthError as getErrorMessage } from "../../utils/authErrors";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";
import type { User } from "../../types/domain";

type UnlinkProvider = "telegram" | "google" | "email" | null;

function AccessMethod({
  icon: Icon,
  name,
  hint,
  children,
}: {
  icon: LucideIcon;
  name: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="ac-method">
      <div className="ac-label">
        <span className="pf-icon">
          <Icon size={20} />
        </span>
        <span>
          {name}
          <small>{hint}</small>
        </span>
      </div>
      <div className="ac-tools">{children}</div>
    </div>
  );
}

export function AccessSettings({
  user,
  config,
  openTelegram,
}: {
  user: User;
  config: ReturnType<typeof useAppConfig>;
  openTelegram: () => void;
}) {
  const { refreshUser, logout } = useAuth();
  const { google_client_id, limits, loaded: configLoaded, providers: appProviders } = config;
  const { isTma, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [linkError, setLinkError] = useState<string | null>(null);
  const [providerBusy, setProviderBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [googleLinkModalOpen, setGoogleLinkModalOpen] = useState(false);
  const [unlinkProviderTarget, setUnlinkProviderTarget] = useState<UnlinkProvider>(null);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [editor, setEditor] = useState<CredentialMode | null>(null);
  const hasUnverifiedEmail = Boolean(user.email && !user.email_verified);
  const { isSoleLoginMethod, canUnlinkEmail } = loginOptions(user);
  const canLinkGoogle =
    !user.providers.google && configLoaded && appProviders.google && Boolean(google_client_id.trim());

  function edit(mode: CredentialMode) {
    setLinkError(null);
    setEditor(mode);
  }

  const handleConfirmUnlink = async () => {
    if (!unlinkProviderTarget) return;
    if (unlinkProviderTarget !== "email" && isSoleLoginMethod) return;
    if (unlinkProviderTarget === "email" && !canUnlinkEmail) return;
    setProviderBusy(true);
    setLinkError(null);
    try {
      await apiRequest(`/auth/link/${unlinkProviderTarget}`, {
        method: "DELETE",
      });
      await refreshUser();
      hapticNotification("success");
      const label =
        unlinkProviderTarget === "telegram"
          ? "Telegram"
          : unlinkProviderTarget === "google"
            ? "Google"
            : "Эл. почта";
      setUnlinkProviderTarget(null);
      toast(`${label} отвязан${unlinkProviderTarget === "email" ? "а" : ""} от аккаунта`);
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = getErrorMessage(err, "Не удалось отвязать способ входа");
      setLinkError(msg);
      toast(msg, "error");
      setUnlinkProviderTarget(null);
    } finally {
      setProviderBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setResendBusy(true);
    setLinkError(null);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      hapticNotification("success");
      toast("Письмо для подтверждения отправлено на вашу почту");
    } catch (err: unknown) {
      hapticNotification("error");
      if (err instanceof ApiError && err.status === 429) {
        const secondsMatch = err.message.match(/(\d+)/);
        const msg = secondsMatch
          ? `Подождите ${secondsMatch[1]} сек. перед повторной отправкой`
          : "Слишком частые запросы. Подождите немного и попробуйте снова";
        setLinkError(msg);
        toast(msg, "error");
      } else {
        const msg = getErrorMessage(err, "Не удалось отправить письмо повторно");
        setLinkError(msg);
        toast(msg, "error");
      }
    } finally {
      setResendBusy(false);
    }
  };

  const handleConfirmLogout = () => {
    setLogoutModalOpen(false);
    logout();
    navigate("/login");
  };

  function unlinkButton(provider: NonNullable<UnlinkProvider>, label: string) {
    return (
      <button
        className="ac-unlink"
        title={"Отвязать " + label}
        aria-label={"Отвязать " + label}
        disabled={providerBusy}
        onClick={() => setUnlinkProviderTarget(provider)}
      >
        <Unlink size={17} />
      </button>
    );
  }

  function externalLogin(provider: "telegram" | "google", label: string) {
    if (user.providers[provider])
      return isSoleLoginMethod ? <small>Единственный вход</small> : unlinkButton(provider, label);
    if (provider === "google" && !canLinkGoogle) return null;
    return (
      <button
        disabled={providerBusy}
        aria-label={"Привязать " + label}
        aria-haspopup="dialog"
        onClick={() => {
          setLinkError(null);
          if (provider === "telegram") openTelegram();
          else setGoogleLinkModalOpen(true);
        }}
      >
        Привязать
      </button>
    );
  }

  return (
    <>
      <div className="pf-heading">
        <h2>Вход и восстановление</h2>
        {user.is_super_admin && <span>Суперадмин</span>}
      </div>
      {linkError && <small role="alert">{linkError}</small>}
      <div className="ac-methods">
        <AccessMethod icon={KeyRound} name="Логин и пароль" hint={user.username || "Логин не задан"}>
          {!user.username && (
            <button disabled={providerBusy} aria-haspopup="dialog" onClick={() => edit("login")}>
              Задать логин
            </button>
          )}
          {(user.providers.password || user.username || user.email) && (
            <button disabled={providerBusy} aria-haspopup="dialog" onClick={() => edit("password")}>
              {user.providers.password ? "Сменить пароль" : "Задать пароль"}
            </button>
          )}
        </AccessMethod>
        <AccessMethod
          icon={Mail}
          name="Почта"
          hint={
            user.email ? (
              <>
                {user.email}
                {user.email_verified && (
                  <span className="ac-status">
                    <Check size={14} />
                    Подтверждена
                  </span>
                )}
              </>
            ) : (
              "Для восстановления доступа"
            )
          }
        >
          <button
            disabled={providerBusy}
            aria-label={user.email ? "Изменить почту" : "Добавить почту"}
            aria-haspopup="dialog"
            onClick={() => edit("email")}
          >
            {user.email ? "Изменить" : "Добавить"}
          </button>
          {canUnlinkEmail && unlinkButton("email", "почту")}
        </AccessMethod>
        {hasUnverifiedEmail && (
          <div className="ac-verify">
            <span>Подтвердите почту по ссылке в письме.</span>
            <button disabled={resendBusy} onClick={handleResendVerification}>
              {resendBusy ? "Отправляем…" : "Отправить ещё раз"}
            </button>
          </div>
        )}
        <AccessMethod
          icon={Send}
          name="Telegram"
          hint={
            user.providers.telegram
              ? user.telegram_username
                ? "@" + user.telegram_username
                : "Подключён"
              : "Не подключён"
          }
        >
          {externalLogin("telegram", "Telegram")}
        </AccessMethod>
        <AccessMethod
          icon={Globe}
          name="Google"
          hint={
            user.providers.google
              ? "Подключён"
              : configLoaded && !canLinkGoogle
                ? "Вход через Google пока недоступен"
                : "Не подключён"
          }
        >
          {externalLogin("google", "Google")}
        </AccessMethod>
      </div>
      <AccountCity city={user.city} limits={limits} configLoaded={configLoaded} />
      {user.is_super_admin && <Pilot />}
      {!isTma && (
        <button className="ac-exit" onClick={() => setLogoutModalOpen(true)}>
          <LogOut size={18} />
          Выйти из аккаунта
        </button>
      )}
      <small>Версия приложения · {appVersion() ?? "локальная"}</small>

      <CredentialSheet
        mode={editor}
        user={user}
        limits={limits}
        onClose={() => setEditor(null)}
        onWarning={setLinkError}
      />
      <GoogleLink
        open={googleLinkModalOpen}
        setOpen={setGoogleLinkModalOpen}
        clientId={canLinkGoogle ? google_client_id : ""}
      />
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={unlinkProviderTarget !== null}
        onClose={() => {
          if (!providerBusy) setUnlinkProviderTarget(null);
        }}
        title={
          unlinkProviderTarget === "telegram"
            ? "Отвязать Telegram?"
            : unlinkProviderTarget === "google"
              ? "Отвязать Google?"
              : "Отвязать почту?"
        }
      >
        <div className="stack">
          <p className="muted">
            {unlinkProviderTarget === "email"
              ? "Адрес электронной почты будет удалён из профиля. Вход по логину и другим привязанным способам сохранится."
              : "Этот способ входа будет отключён. Для доступа к профилю используйте другой привязанный способ."}
          </p>
          <div className="row wrap">
            <button
              type="button"
              className="btn danger"
              disabled={providerBusy}
              onClick={handleConfirmUnlink}
            >
              {providerBusy ? "Отвязываем..." : "Отвязать"}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={providerBusy}
              onClick={() => setUnlinkProviderTarget(null)}
            >
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Logout Confirm Modal */}
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
        title="Выйти из аккаунта?"
      >
        <div className="stack">
          <p className="muted">Для возвращения в кабинет потребуется войти снова.</p>
          <div className="row wrap">
            <button type="button" className="btn danger" onClick={handleConfirmLogout}>
              Выйти
            </button>
            <button type="button" className="btn ghost" onClick={() => setLogoutModalOpen(false)}>
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>
    </>
  );
}
