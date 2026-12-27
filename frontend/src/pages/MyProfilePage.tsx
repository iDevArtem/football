import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { appVersion } from "../pwa/registerPwa";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Dumbbell,
  ExternalLink,
  Globe,
  GraduationCap,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  Pencil,
  RefreshCw,
  Send,
  Unlink,
  type LucideIcon,
} from "lucide-react";
import { ApiError, apiRequest } from "../api/client";
import { ProfileFrame, Identity } from "../components/football/ProfileFrame";
import { sections, loginOptions, type AccountTab } from "../components/account/settings";
import { CoachSettings } from "../components/account/CoachSettings";
import { OrganizerSettings } from "../components/account/OrganizerSettings";
import { CityPicker } from "../components/ui/CityPicker";
import { isStandalonePwa, openTelegramLink } from "../utils/pwa";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubSummary, GameSummary, User } from "../types/domain";

import {
  formatAuthError as getErrorMessage,
  passwordHint,
  usernameHint,
  validUsername,
} from "../utils/authErrors";
import { copyToClipboard } from "../utils/clipboard";
import "../components/account/account.css";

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

export function MyProfilePage({ activeTab }: { activeTab: AccountTab }) {
  const { user, refreshUser, logout } = useAuth();
  const {
    bot_username,
    google_client_id,
    limits,
    providers: appProviders,
    loaded: configLoaded,
    retry,
  } = useAppConfig();
  const { isTma, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const { selectedCity, setSelectedCity, availableCities, registerCities } = useCityFilter();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const handleSelectTab = (nextTab: AccountTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", nextTab);
    setSearchParams(nextParams, { replace: true });
  };
  const [cityOpen, setCityOpen] = useState(false);
  const [idOpen, setIdOpen] = useState(false);

  // Account & Notifications Tab state
  const [notifyDmGames, setNotifyDmGames] = useState(user?.notify_dm_games ?? true);
  const [savingNotify, setSavingNotify] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [providerBusy, setProviderBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [checkingRefresh, setCheckingRefresh] = useState(false);

  // Telegram link modal
  const [tgLinkModalOpen, setTgLinkModalOpen] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgDeepLink, setTgDeepLink] = useState<string | null>(null);
  const [tgCopied, setTgCopied] = useState(false);
  const [tgModalError, setTgModalError] = useState<string | null>(null);
  const tgWidgetRef = useRef<HTMLDivElement>(null);

  // Google link modal
  const [googleLinkModalOpen, setGoogleLinkModalOpen] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleModalError, setGoogleModalError] = useState<string | null>(null);
  const googleLinkBtnRef = useRef<HTMLDivElement>(null);

  // Login link modal
  const [loginLinkModalOpen, setLoginLinkModalOpen] = useState(false);
  const [linkUsernameValue, setLinkUsernameValue] = useState("");
  const [linkLoginPasswordValue, setLinkLoginPasswordValue] = useState("");
  const [loginLinkBusy, setLoginLinkBusy] = useState(false);
  const [loginModalError, setLoginModalError] = useState<string | null>(null);

  // Email link modal
  const [emailLinkModalOpen, setEmailLinkModalOpen] = useState(false);
  const [linkEmailValue, setLinkEmailValue] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailModalError, setEmailModalError] = useState<string | null>(null);

  // Change password modal
  const [changePasswordModalOpen, setChangePasswordModalOpen] = useState(false);
  const [currentPasswordValue, setCurrentPasswordValue] = useState("");
  const [newPasswordValue, setNewPasswordValue] = useState("");
  const [confirmNewPasswordValue, setConfirmNewPasswordValue] = useState("");
  const [changePasswordBusy, setChangePasswordBusy] = useState(false);
  const [changePasswordError, setChangePasswordError] = useState<string | null>(null);

  // Confirm modals for Account tab
  const [unlinkProviderTarget, setUnlinkProviderTarget] = useState<UnlinkProvider>(null);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);

  useEffect(() => {
    if (!cityOpen) return;
    let cancelled = false;
    registerCities([user?.city]);
    apiRequest<ClubSummary[]>("/clubs/my")
      .then((clubs) => {
        if (!cancelled) registerCities(clubs.map((c) => c.city));
      })
      .catch(() => {
        /* The picker also accepts typed cities. */
      });
    return () => {
      cancelled = true;
    };
  }, [cityOpen, user?.city, registerCities]);

  useEffect(() => {
    if (!configLoaded || !cityOpen || availableCities.length > 0) {
      return;
    }
    let cancelled = false;
    Promise.allSettled([
      apiRequest<GameSummary[]>("/games/public"),
      apiRequest<ClubSummary[]>(limits ? `/clubs?limit=${limits.max_clubs_per_page}` : "/clubs"),
    ]).then(([gamesRes, clubsRes]) => {
      if (cancelled) return;
      const cities: (string | null | undefined)[] = [];
      if (gamesRes.status === "fulfilled" && Array.isArray(gamesRes.value)) {
        for (const game of gamesRes.value) {
          cities.push(game.city);
        }
      }
      if (clubsRes.status === "fulfilled" && Array.isArray(clubsRes.value)) {
        for (const club of clubsRes.value) {
          cities.push(club.city);
        }
      }
      if (cities.length > 0) {
        registerCities(cities);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cityOpen, availableCities.length, registerCities, limits, configLoaded]);

  useEffect(() => {
    setNotifyDmGames(user?.notify_dm_games ?? true);
  }, [user?.notify_dm_games]);
  useEffect(() => {
    if (user?.providers.telegram && tgLinkModalOpen) {
      setTgLinkModalOpen(false);
      setTgDeepLink(null);
      setTgModalError(null);
      hapticNotification("success");
      toast("Telegram успешно подключён");
    }
  }, [user?.providers.telegram, tgLinkModalOpen, hapticNotification, toast]);

  const cleanBotUsername = bot_username.trim().replace(/^@+/, "");
  const canLinkGoogle =
    Boolean(user && !user.providers.google) &&
    configLoaded &&
    appProviders.google &&
    Boolean(google_client_id.trim());

  // Google GSI setup inside Google Link Modal
  useEffect(() => {
    if (!googleLinkModalOpen || !canLinkGoogle || !googleLinkBtnRef.current) {
      return;
    }
    let cancelled = false;

    const renderButton = () => {
      const gsi = (window as any).google?.accounts?.id;
      if (!gsi || !googleLinkBtnRef.current || cancelled) return;

      googleLinkBtnRef.current.innerHTML = "";
      gsi.initialize({
        client_id: google_client_id,
        callback: async (response: { credential?: string }) => {
          if (!response?.credential) {
            setGoogleModalError("Google не вернул токен авторизации");
            return;
          }
          setGoogleBusy(true);
          setGoogleModalError(null);
          setLinkError(null);
          try {
            await apiRequest("/auth/link/google", {
              method: "POST",
              body: JSON.stringify({ id_token: response.credential }),
            });
            await refreshUser();
            hapticNotification("success");
            setGoogleLinkModalOpen(false);
            toast("Аккаунт Google успешно привязан");
          } catch (err: unknown) {
            hapticNotification("error");
            setGoogleModalError(getErrorMessage(err, "Не удалось привязать Google"));
          } finally {
            setGoogleBusy(false);
          }
        },
      });

      gsi.renderButton(googleLinkBtnRef.current, {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "continue_with",
        locale: "ru",
        width: Math.min(280, googleLinkBtnRef.current.clientWidth || 280),
      });
    };

    if ((window as any).google?.accounts?.id) {
      renderButton();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.getElementById("google-gsi-script") as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener("load", renderButton);
      return () => {
        cancelled = true;
        existingScript.removeEventListener("load", renderButton);
      };
    }

    const script = document.createElement("script");
    script.id = "google-gsi-script";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.addEventListener("load", renderButton);
    document.head.appendChild(script);

    return () => {
      cancelled = true;
      script.removeEventListener("load", renderButton);
    };
  }, [googleLinkModalOpen, canLinkGoogle, google_client_id, refreshUser, hapticNotification, toast]);

  // Telegram Login Widget fallback inside Telegram Link Modal
  useEffect(() => {
    if (!tgLinkModalOpen || !cleanBotUsername || isTma || !tgWidgetRef.current) {
      return;
    }

    const container = tgWidgetRef.current;
    container.innerHTML = "";

    const callbackName = "__onTelegramLinkWidgetAuth";
    (window as any)[callbackName] = async (authData: Record<string, unknown>) => {
      setTgBusy(true);
      setTgModalError(null);
      try {
        await apiRequest("/auth/link/telegram-widget", {
          method: "POST",
          body: JSON.stringify(authData),
        });
        await refreshUser();
        hapticNotification("success");
        setTgLinkModalOpen(false);
        setTgDeepLink(null);
        toast("Telegram успешно подключён");
      } catch (err: unknown) {
        hapticNotification("error");
        setTgModalError(getErrorMessage(err, "Не удалось подключить Telegram через виджет"));
      } finally {
        setTgBusy(false);
      }
    };

    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", cleanBotUsername);
    script.setAttribute("data-size", "medium");
    script.setAttribute("data-request-access", "write");
    script.setAttribute("data-onauth", `${callbackName}(user)`);
    container.appendChild(script);

    return () => {
      container.innerHTML = "";
      delete (window as any)[callbackName];
    };
  }, [tgLinkModalOpen, cleanBotUsername, isTma, refreshUser, hapticNotification, toast]);

  if (!user) return null;

  const hasUnverifiedEmail = Boolean(user.email && !user.email_verified);
  const { isSoleLoginMethod, canUnlinkEmail } = loginOptions(user);
  const name = user.display_name || user.first_name || user.username || "Игрок";
  // Handlers: Account & Notifications tab
  const openTelegramLinkModal = async () => {
    setTgLinkModalOpen(true);
    setTgDeepLink(null);
    setTgModalError(null);
    setTgCopied(false);
    setTgBusy(true);
    try {
      const res = await apiRequest<{ deep_link: string; expires_in: number }>("/auth/link/telegram-token", {
        method: "POST",
      });
      setTgDeepLink(res.deep_link);
    } catch (err: unknown) {
      setTgModalError(getErrorMessage(err, "Не удалось создать ссылку для подключения Telegram"));
    } finally {
      setTgBusy(false);
    }
  };

  const handleCopyDeepLink = async () => {
    if (!tgDeepLink) return;
    const ok = await copyToClipboard(tgDeepLink);
    if (ok) {
      setTgCopied(true);
      toast("Ссылка скопирована");
      window.setTimeout(() => setTgCopied(false), 2000);
    } else {
      setTgModalError("Не удалось скопировать ссылку. Скопируйте её вручную.");
    }
  };

  const handleRefreshLinkStatus = async () => {
    setCheckingRefresh(true);
    setTgModalError(null);
    setLinkError(null);
    try {
      await refreshUser();
    } finally {
      setCheckingRefresh(false);
    }
  };

  const handleLinkLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoginModalError(null);
    const cleanUsername = linkUsernameValue.trim();
    if (!validUsername(cleanUsername, limits)) {
      setLoginModalError(usernameHint(limits));
      return;
    }
    if (
      !user.providers.password &&
      limits &&
      Array.from(linkLoginPasswordValue).length < limits.min_password_length
    ) {
      setLoginModalError(passwordHint(limits));
      return;
    }

    setLoginLinkBusy(true);
    try {
      const payload: Record<string, string> = { username: cleanUsername };
      if (!user.providers.password && linkLoginPasswordValue) {
        payload.password = linkLoginPasswordValue;
      }
      await apiRequest("/auth/link/login", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setLinkUsernameValue("");
      setLinkLoginPasswordValue("");
      await refreshUser();
      hapticNotification("success");
      setLoginLinkModalOpen(false);
      toast("Логин успешно задан");
    } catch (err: unknown) {
      hapticNotification("error");
      setLoginModalError(getErrorMessage(err, "Не удалось задать логин"));
    } finally {
      setLoginLinkBusy(false);
    }
  };

  const handleLinkEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEmailModalError(null);
    const trimmedEmail = linkEmailValue.trim();
    if (!trimmedEmail) {
      setEmailModalError("Введите email");
      return;
    }

    setEmailBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: User; verification_sent: boolean | null }>(
        "/auth/link/email",
        {
          method: "POST",
          body: JSON.stringify({
            email: trimmedEmail,
          }),
        },
      );
      await refreshUser();
      setEmailLinkModalOpen(false);
      const failed = !res.user.email_verified && res.verification_sent !== true;
      const message = failed
        ? "Почта сохранена, но письмо не отправлено. Нажмите «Отправить ещё раз»."
        : res.user.email_verified
          ? "Почта сохранена"
          : "Письмо отправлено. Проверьте почту.";
      hapticNotification(failed ? "error" : "success");
      setLinkError(failed ? message : null);
      toast(message, failed ? "error" : "info");
    } catch (err: unknown) {
      hapticNotification("error");
      setEmailModalError(getErrorMessage(err, "Не удалось привязать электронную почту"));
    } finally {
      setEmailBusy(false);
    }
  };

  const handleChangePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setChangePasswordError(null);
    if (user.providers.password && !currentPasswordValue) {
      setChangePasswordError("Введите текущий пароль");
      return;
    }
    if (limits && Array.from(newPasswordValue).length < limits.min_password_length) {
      setChangePasswordError(passwordHint(limits));
      return;
    }
    if (newPasswordValue !== confirmNewPasswordValue) {
      setChangePasswordError("Пароли не совпадают");
      return;
    }

    setChangePasswordBusy(true);
    try {
      const payload: Record<string, string> = {
        new_password: newPasswordValue,
      };
      if (user.providers.password) {
        payload.current_password = currentPasswordValue;
      }
      await apiRequest("/auth/change-password", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setCurrentPasswordValue("");
      setNewPasswordValue("");
      setConfirmNewPasswordValue("");
      await refreshUser();
      hapticNotification("success");
      setChangePasswordModalOpen(false);
      toast("Пароль успешно обновлён");
    } catch (err: unknown) {
      hapticNotification("error");
      setChangePasswordError(getErrorMessage(err, "Не удалось сменить пароль"));
    } finally {
      setChangePasswordBusy(false);
    }
  };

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
        onClick={
          provider === "telegram"
            ? openTelegramLinkModal
            : () => {
                setGoogleModalError(null);
                setGoogleLinkModalOpen(true);
              }
        }
      >
        Привязать
      </button>
    );
  }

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
        >
          <div className="pf-quick ac-quick">
            <Link to="/cabinet/profile/edit">
              <Pencil size={17} />
              Изменить профиль
            </Link>
            <button onClick={() => handleSelectTab("coach")}>
              <GraduationCap size={20} />
              Данные тренера
            </button>
          </div>
        </Identity>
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
                <div className="pf-heading">
                  <h2>Вход и восстановление</h2>
                  {user.is_super_admin && <span>Суперадмин</span>}
                </div>
                {linkError && <small role="alert">{linkError}</small>}
                <div className="ac-methods">
                  <AccessMethod
                    icon={KeyRound}
                    name="Логин и пароль"
                    hint={user.username || "Логин не задан"}
                  >
                    {!user.username && (
                      <button
                        disabled={providerBusy}
                        onClick={() => {
                          setLoginModalError(null);
                          setLinkUsernameValue("");
                          setLinkLoginPasswordValue("");
                          setLoginLinkModalOpen(true);
                        }}
                      >
                        Задать логин
                      </button>
                    )}
                    {(user.providers.password || user.username || user.email) && (
                      <button
                        disabled={providerBusy}
                        onClick={() => {
                          setChangePasswordError(null);
                          setCurrentPasswordValue("");
                          setNewPasswordValue("");
                          setConfirmNewPasswordValue("");
                          setChangePasswordModalOpen(true);
                        }}
                      >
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
                      onClick={() => {
                        setEmailModalError(null);
                        setLinkEmailValue(user.email || "");
                        setEmailLinkModalOpen(true);
                      }}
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
                <button className="pf-privacy" onClick={() => setCityOpen(true)} aria-haspopup="dialog">
                  <MapPin size={21} />
                  <span>
                    {selectedCity}
                    <small>Город для афиши и каталогов</small>
                  </span>
                  <ChevronRight size={17} />
                </button>
                {!isTma && (
                  <button className="ac-exit" onClick={() => setLogoutModalOpen(true)}>
                    <LogOut size={18} />
                    Выйти из аккаунта
                  </button>
                )}
                <small>Версия приложения · {appVersion() ?? "локальная"}</small>
              </>
            )}
            {activeTab === "notifications" && (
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
                      {cleanBotUsername && (
                        <a
                          href={`https://t.me/${cleanBotUsername}`}
                          target="_blank"
                          rel="noreferrer"
                          className="games-action"
                          onClick={(e) => {
                            if (isStandalonePwa() || isTma) {
                              e.preventDefault();
                              openTelegramLink(`https://t.me/${cleanBotUsername}`);
                            }
                          }}
                        >
                          Запустить бота
                        </a>
                      )}
                      <button
                        className="games-secondary"
                        disabled={checkingRefresh}
                        onClick={handleRefreshLinkStatus}
                      >
                        <RefreshCw size={16} />
                        {checkingRefresh ? "Проверяем…" : "Проверить"}
                      </button>
                    </div>
                  ) : (
                    <button className="games-action" onClick={openTelegramLinkModal}>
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
                  <Link to="/training?tab=mine&tickets=1">
                    <Dumbbell size={21} />
                    <span>
                      Тренировки<small>Изменения и напоминания о занятиях</small>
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
      <ModalSheet
        open={cityOpen}
        title="Город показа"
        className="games-sheet pf-sheet"
        onClose={() => setCityOpen(false)}
      >
        <p>Город для афиши и каталогов на этом устройстве. Город в профиле останется прежним.</p>
        <CityPicker
          suggested={[user.city]}
          city={selectedCity === ALL_CITIES ? "" : selectedCity}
          onPick={(city) => {
            setSelectedCity(city);
            setCityOpen(false);
            toast(city || ALL_CITIES);
          }}
        />
      </ModalSheet>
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
      {/* Telegram Link Modal */}
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={tgLinkModalOpen}
        onClose={() => setTgLinkModalOpen(false)}
        title="Привязать Telegram"
      >
        <div className="stack">
          <p className="muted">
            Перейдите по ссылке в Telegram и нажмите <strong>Start</strong> в боте, затем нажмите «Я подключил
            — обновить».
          </p>

          {tgBusy && !tgDeepLink ? <p className="muted">Генерируем ссылку...</p> : null}

          {tgDeepLink ? (
            <div className="stack">
              <div className="row">
                <input type="text" aria-label="Ссылка для привязки Telegram" readOnly value={tgDeepLink} />
                <button type="button" className="btn secondary" onClick={handleCopyDeepLink}>
                  {tgCopied ? (
                    <Check size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                  ) : (
                    <Copy size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                  )}
                  {tgCopied ? "Скопировано" : "Копия"}
                </button>
              </div>

              <div className="row wrap">
                <a
                  href={tgDeepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="btn primary"
                  onClick={(e) => {
                    if (isStandalonePwa() || isTma) {
                      e.preventDefault();
                      openTelegramLink(tgDeepLink);
                    }
                  }}
                >
                  <ExternalLink size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                  Открыть в Telegram
                </a>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={checkingRefresh}
                  onClick={handleRefreshLinkStatus}
                >
                  <RefreshCw size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                  {checkingRefresh ? "Проверяем..." : "Проверить подключение"}
                </button>
              </div>
            </div>
          ) : null}

          {cleanBotUsername && !isTma ? (
            <div className="stack">
              <div className="ac-or">или виджет Telegram</div>
              <div ref={tgWidgetRef} />
            </div>
          ) : null}

          {tgModalError ? (
            <small className="red" role="alert">
              {tgModalError}
            </small>
          ) : null}

          <div className="row wrap">
            {!tgDeepLink && !tgBusy ? (
              <button type="button" className="btn secondary" onClick={openTelegramLinkModal}>
                Повторить
              </button>
            ) : null}
            <button type="button" className="btn ghost" onClick={() => setTgLinkModalOpen(false)}>
              Закрыть
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Google Link Modal */}
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={googleLinkModalOpen}
        onClose={() => {
          if (!googleBusy) setGoogleLinkModalOpen(false);
        }}
        title="Привязать Google"
      >
        <div className="stack">
          <p className="muted">Выберите Google-аккаунт для быстрого входа в личный кабинет.</p>
          {canLinkGoogle ? (
            <div ref={googleLinkBtnRef} />
          ) : (
            <p className="muted">Google OAuth не настроен для этого окружения.</p>
          )}
          {googleBusy ? <p className="muted">Привязываем аккаунт...</p> : null}
          {googleModalError ? (
            <small className="red" role="alert">
              {googleModalError}
            </small>
          ) : null}
          <div>
            <button
              type="button"
              className="btn ghost"
              disabled={googleBusy}
              onClick={() => setGoogleLinkModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Login Link Modal */}
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={loginLinkModalOpen}
        onClose={() => {
          if (!loginLinkBusy) setLoginLinkModalOpen(false);
        }}
        title="Задать логин"
      >
        <form className="stack" onSubmit={handleLinkLoginSubmit}>
          <p className="muted">Логин задаётся один раз и используется для входа вместе с паролем.</p>
          <label className="field">
            Логин
            <input
              type="text"
              autoComplete="username"
              value={linkUsernameValue}
              onChange={(e) => setLinkUsernameValue(e.target.value)}
              placeholder="alex_99"
              minLength={limits?.min_username_length}
              maxLength={limits?.max_username_length}
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={loginLinkBusy}
            />
            <small>{usernameHint(limits)}</small>
          </label>
          {!user.providers.password ? (
            <label className="field">
              Пароль
              <input
                type="password"
                autoComplete="new-password"
                value={linkLoginPasswordValue}
                onChange={(e) => setLinkLoginPasswordValue(e.target.value)}
                placeholder={passwordHint(limits)}
                minLength={limits?.min_password_length}
                required
                disabled={loginLinkBusy}
              />
            </label>
          ) : null}
          {loginModalError ? (
            <small className="red" role="alert">
              {loginModalError}
            </small>
          ) : null}
          <div className="row wrap">
            <button type="submit" className="btn primary" disabled={loginLinkBusy}>
              {loginLinkBusy ? "Сохраняем..." : "Сохранить"}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={loginLinkBusy}
              onClick={() => setLoginLinkModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Email Link Modal */}
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={emailLinkModalOpen}
        onClose={() => {
          if (!emailBusy) setEmailLinkModalOpen(false);
        }}
        title={user.email ? "Изменить почту" : "Добавить почту"}
      >
        <form className="stack" onSubmit={handleLinkEmailSubmit}>
          <p className="muted">
            Почта используется для восстановления пароля и подтверждения профиля при создании клубов.
          </p>
          <label className="field">
            Эл. почта
            <input
              type="email"
              value={linkEmailValue}
              onChange={(e) => setLinkEmailValue(e.target.value)}
              placeholder="name@example.com"
              required
              disabled={emailBusy}
            />
          </label>
          {emailModalError ? (
            <small className="red" role="alert">
              {emailModalError}
            </small>
          ) : null}
          <div className="row wrap">
            <button type="submit" className="btn primary" disabled={emailBusy}>
              {emailBusy ? "Сохраняем..." : "Сохранить"}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={emailBusy}
              onClick={() => setEmailLinkModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Change Password Modal */}
      <ModalSheet
        className="games-sheet pf-sheet board-form ac-sheet"
        open={changePasswordModalOpen}
        onClose={() => {
          if (!changePasswordBusy) setChangePasswordModalOpen(false);
        }}
        title={user.providers.password ? "Смена пароля" : "Установка пароля"}
      >
        <form className="stack" onSubmit={handleChangePasswordSubmit}>
          {user.providers.password ? (
            <label className="field">
              Текущий пароль
              <input
                type="password"
                autoComplete="current-password"
                value={currentPasswordValue}
                onChange={(e) => setCurrentPasswordValue(e.target.value)}
                required
                disabled={changePasswordBusy}
              />
            </label>
          ) : null}
          <label className="field">
            Новый пароль
            <input
              type="password"
              autoComplete="new-password"
              value={newPasswordValue}
              onChange={(e) => setNewPasswordValue(e.target.value)}
              placeholder={passwordHint(limits)}
              minLength={limits?.min_password_length}
              required
              disabled={changePasswordBusy}
            />
          </label>
          <label className="field">
            Повторите новый пароль
            <input
              type="password"
              autoComplete="new-password"
              value={confirmNewPasswordValue}
              onChange={(e) => setConfirmNewPasswordValue(e.target.value)}
              placeholder="Повторите пароль"
              minLength={limits?.min_password_length}
              required
              disabled={changePasswordBusy}
            />
          </label>
          {changePasswordError ? (
            <small className="red" role="alert">
              {changePasswordError}
            </small>
          ) : null}
          <div className="row wrap">
            <button type="submit" className="btn primary" disabled={changePasswordBusy}>
              {changePasswordBusy ? "Сохраняем..." : "Сохранить пароль"}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={changePasswordBusy}
              onClick={() => setChangePasswordModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Unlink Provider Confirm Modal */}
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
    </ProfileFrame>
  );
}
