// frontend/src/pages/MyProfilePage.tsx
import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Award,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Mail,
  MessageCircle,
  RefreshCw,
  Save,
  Shield,
  Unlink,
  UserCheck,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { POSITION_LABELS } from "../components/PositionBadges";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { PositionCode, PreferredFoot, User } from "../types/domain";

const ALL_POSITIONS: PositionCode[] = ["GK", "DEF", "MID", "FWD"];

const FOOT_OPTIONS: { value: PreferredFoot | ""; label: string }[] = [
  { value: "", label: "Не указана" },
  { value: "right", label: "Правая" },
  { value: "left", label: "Левая" },
  { value: "both", label: "Обе" },
];

export function MyProfilePage() {
  const { user, refreshUser } = useAuth();
  const { bot_username, google_client_id, providers: appProviders, loaded: configLoaded } =
    useAppConfig();
  const { hapticNotification } = useTelegram();

  // Section 1: Player & Coach profile form state
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [displayName, setDisplayName] = useState(user?.display_name || "");
  const [city, setCity] = useState(user?.city || "");
  const [bio, setBio] = useState(user?.bio || "");
  const [primaryPosition, setPrimaryPosition] = useState<PositionCode | "">(
    user?.player_profile?.primary_position || ""
  );
  const [secondaryPositions, setSecondaryPositions] = useState<PositionCode[]>(
    user?.player_profile?.secondary_positions || []
  );
  const [preferredFoot, setPreferredFoot] = useState<PreferredFoot | "">(
    user?.player_profile?.preferred_foot || ""
  );
  const [coachSpecialization, setCoachSpecialization] = useState(
    user?.coach_profile?.specialization || ""
  );
  const [coachExperienceYears, setCoachExperienceYears] = useState(
    user?.coach_profile?.experience_years !== null &&
      user?.coach_profile?.experience_years !== undefined
      ? String(user.coach_profile.experience_years)
      : ""
  );
  const [coachBio, setCoachBio] = useState(user?.coach_profile?.bio || "");
  const [notifyDmGames, setNotifyDmGames] = useState(user?.notify_dm_games ?? true);

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);

  // Section 2: Account linking state
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);

  // Telegram linking
  const [tgBusy, setTgBusy] = useState(false);
  const [tgDeepLink, setTgDeepLink] = useState<string | null>(null);
  const [tgCopied, setTgCopied] = useState(false);
  const [checkingRefresh, setCheckingRefresh] = useState(false);

  // Email linking / verification
  const [linkEmailValue, setLinkEmailValue] = useState(user?.email || "");
  const [linkPasswordValue, setLinkPasswordValue] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);

  // Google linking
  const googleLinkBtnRef = useRef<HTMLDivElement>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const applyProfileToForm = (data: User) => {
    setDisplayName(data.display_name || "");
    setCity(data.city || "");
    setBio(data.bio || "");
    const primary = data.player_profile?.primary_position || "";
    setPrimaryPosition(primary);
    setSecondaryPositions(
      (data.player_profile?.secondary_positions || []).filter((p) => p !== primary).slice(0, 3)
    );
    setPreferredFoot(data.player_profile?.preferred_foot || "");
    setCoachSpecialization(data.coach_profile?.specialization || "");
    setCoachExperienceYears(
      data.coach_profile?.experience_years !== null &&
        data.coach_profile?.experience_years !== undefined
        ? String(data.coach_profile.experience_years)
        : ""
    );
    setCoachBio(data.coach_profile?.bio || "");
    setNotifyDmGames(Boolean(data.notify_dm_games));
    if (data.email && !linkEmailValue) {
      setLinkEmailValue(data.email);
    }
  };

  useEffect(() => {
    let cancelled = false;
    apiRequest<User>("/users/me/profile")
      .then((data) => {
        if (!cancelled) {
          applyProfileToForm(data);
          setProfileLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled && user) {
          applyProfileToForm(user);
          setProfileLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (user?.providers.telegram && tgDeepLink) {
      setTgDeepLink(null);
      setLinkNotice("Telegram успешно подключён!");
    }
  }, [user?.providers.telegram, tgDeepLink]);

  useEffect(() => {
    if (user?.email && !user.providers.email && !linkEmailValue) {
      setLinkEmailValue(user.email);
    }
  }, [user?.email, user?.providers.email, linkEmailValue]);

  const showGoogleLink =
    Boolean(user && !user.providers.google) &&
    configLoaded &&
    appProviders.google &&
    Boolean(google_client_id.trim());

  useEffect(() => {
    if (!showGoogleLink || !googleLinkBtnRef.current) return;
    let cancelled = false;

    const renderButton = () => {
      const gsi = (window as any).google?.accounts?.id;
      if (!gsi || !googleLinkBtnRef.current || cancelled) return;

      googleLinkBtnRef.current.innerHTML = "";
      gsi.initialize({
        client_id: google_client_id,
        callback: async (response: { credential?: string }) => {
          if (!response?.credential) {
            setLinkError("Google не вернул токен авторизации");
            return;
          }
          setGoogleBusy(true);
          setLinkError(null);
          setLinkNotice(null);
          try {
            await apiRequest("/auth/link/google", {
              method: "POST",
              body: JSON.stringify({ id_token: response.credential }),
            });
            await refreshUser();
            hapticNotification("success");
            setLinkNotice("Аккаунт Google успешно привязан");
          } catch (err: any) {
            hapticNotification("error");
            setLinkError(err?.message || "Не удалось привязать Google");
          } finally {
            setGoogleBusy(false);
          }
        },
      });

      gsi.renderButton(googleLinkBtnRef.current, {
        theme: "filled_black",
        size: "medium",
        shape: "pill",
        text: "continue_with",
        locale: "ru",
        width: 260,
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
  }, [showGoogleLink, google_client_id, refreshUser, hapticNotification]);

  if (!user) return null;

  const handleSelectPrimary = (pos: PositionCode | "") => {
    setPrimaryPosition(pos);
    if (pos) {
      setSecondaryPositions((prev) => prev.filter((item) => item !== pos));
    }
  };

  const handleToggleSecondary = (pos: PositionCode) => {
    if (pos === primaryPosition) return;
    setSecondaryPositions((prev) => {
      if (prev.includes(pos)) {
        return prev.filter((item) => item !== pos);
      }
      if (prev.length >= 3) {
        return prev;
      }
      return [...prev, pos];
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setProfileError("Укажите отображаемое имя");
      return;
    }

    let parsedExp: number | null = null;
    if (coachExperienceYears.trim() !== "") {
      const n = Number(coachExperienceYears);
      if (!Number.isInteger(n) || n < 0 || n > 80) {
        setProfileError("Опыт тренера должен быть целым числом от 0 до 80 лет");
        return;
      }
      parsedExp = n;
    }

    setSavingProfile(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          display_name: trimmedName,
          city: city.trim() || null,
          bio: bio.trim() || null,
          player_profile: {
            primary_position: primaryPosition || null,
            secondary_positions: secondaryPositions.filter((p) => p !== primaryPosition).slice(0, 3),
            preferred_foot: preferredFoot || null,
          },
          coach_profile: {
            specialization: coachSpecialization.trim() || null,
            experience_years: parsedExp,
            bio: coachBio.trim() || null,
          },
          notify_dm_games: notifyDmGames,
        }),
      });
      applyProfileToForm(updated);
      await refreshUser();
      hapticNotification("success");
      setProfileSuccess("Профиль успешно сохранён");
    } catch (err: any) {
      hapticNotification("error");
      setProfileError(err?.message || "Не удалось сохранить профиль");
    } finally {
      setSavingProfile(false);
    }
  };

  const linkedMethodsCount = [
    user.providers.email,
    user.providers.google,
    user.providers.telegram,
  ].filter(Boolean).length;
  const isSoleLoginMethod = linkedMethodsCount <= 1;

  const handleStartTelegramLink = async () => {
    setTgBusy(true);
    setLinkError(null);
    setLinkNotice(null);
    setTgCopied(false);
    try {
      const res = await apiRequest<{ deep_link: string; expires_in: number }>(
        "/auth/link/telegram-token",
        { method: "POST" }
      );
      setTgDeepLink(res.deep_link);
      window.open(res.deep_link, "_blank", "noopener,noreferrer");
      hapticNotification("success");
    } catch (err: any) {
      hapticNotification("error");
      setLinkError(err?.message || "Не удалось создать ссылку для подключения Telegram");
    } finally {
      setTgBusy(false);
    }
  };

  const handleCopyDeepLink = async () => {
    if (!tgDeepLink) return;
    try {
      await navigator.clipboard.writeText(tgDeepLink);
      setTgCopied(true);
      setTimeout(() => setTgCopied(false), 2000);
    } catch {
      setLinkError("Не удалось скопировать ссылку. Скопируйте её вручную.");
    }
  };

  const handleRefreshLinkStatus = async () => {
    setCheckingRefresh(true);
    setLinkError(null);
    try {
      await refreshUser();
    } finally {
      setCheckingRefresh(false);
    }
  };

  const handleUnlinkProvider = async (provider: "telegram" | "google") => {
    if (isSoleLoginMethod) return;
    setLinkError(null);
    setLinkNotice(null);
    if (provider === "telegram") setTgBusy(true);
    if (provider === "google") setGoogleBusy(true);
    try {
      await apiRequest(`/auth/link/${provider}`, { method: "DELETE" });
      await refreshUser();
      hapticNotification("success");
      setLinkNotice(
        provider === "telegram" ? "Telegram отвязан от аккаунта" : "Google отвязан от аккаунта"
      );
    } catch (err: any) {
      hapticNotification("error");
      setLinkError(err?.message || "Не удалось отвязать способ входа");
    } finally {
      setTgBusy(false);
      setGoogleBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setResendBusy(true);
    setLinkError(null);
    setLinkNotice(null);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      hapticNotification("success");
      setLinkNotice("Письмо для подтверждения отправлено на вашу почту");
    } catch (err: any) {
      hapticNotification("error");
      setLinkError(err?.message || "Не удалось отправить письмо повторно");
    } finally {
      setResendBusy(false);
    }
  };

  const handleLinkEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    setLinkNotice(null);

    const trimmedEmail = linkEmailValue.trim();
    if (!trimmedEmail) {
      setLinkError("Введите email");
      return;
    }
    if (linkPasswordValue.length < 8) {
      setLinkError("Пароль должен содержать минимум 8 символов");
      return;
    }

    setEmailBusy(true);
    try {
      await apiRequest("/auth/link/email", {
        method: "POST",
        body: JSON.stringify({
          email: trimmedEmail,
          password: linkPasswordValue,
        }),
      });
      setLinkPasswordValue("");
      await refreshUser();
      hapticNotification("success");
      setLinkNotice("Email и пароль привязаны к аккаунту");
    } catch (err: any) {
      hapticNotification("error");
      setLinkError(err?.message || "Не удалось привязать Email и пароль");
    } finally {
      setEmailBusy(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-extrabold text-white">Мой профиль</h2>
        <p className="text-xs text-slate-400 mt-1">
          Настройте игровое амплуа, профиль тренера и способы входа в аккаунт.
        </p>
      </div>

      {/* Section 1: Player & Coach Profile */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-6"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-bold text-white">Профиль игрока и тренера</h3>
          </div>
          {!profileLoaded && (
            <span className="text-[11px] text-slate-500">Загрузка...</span>
          )}
        </div>

        {profileError && (
          <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{profileError}</span>
          </div>
        )}

        {profileSuccess && (
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{profileSuccess}</span>
          </div>
        )}

        {/* Basic Info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1.5">
              Отображаемое имя *
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={80}
              required
              placeholder="Александр К."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1.5">
              Город
            </label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              maxLength={100}
              placeholder="Киев"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-slate-300 block mb-1.5">
            О себе
          </label>
          <textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Любимый стиль игры, удобное время и опыт..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition resize-y"
          />
        </div>

        {/* Positions & Foot */}
        <div className="pt-4 border-t border-slate-800 space-y-4">
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-2">
              Основная позиция
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSelectPrimary("")}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  primaryPosition === ""
                    ? "bg-slate-700 text-white border-slate-500"
                    : "bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-700"
                }`}
              >
                Не указана
              </button>
              {ALL_POSITIONS.map((pos) => {
                const active = primaryPosition === pos;
                return (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => handleSelectPrimary(pos)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50"
                        : "bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700"
                    }`}
                  >
                    {POSITION_LABELS[pos]} ({pos})
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-xs font-semibold text-slate-300">
                Дополнительные позиции (до 3)
              </label>
              <span className="text-[11px] text-slate-500">
                Выбрано: {secondaryPositions.length}/3
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {ALL_POSITIONS.map((pos) => {
                const isPrimary = pos === primaryPosition;
                const isSelected = secondaryPositions.includes(pos);
                const limitReached = !isSelected && secondaryPositions.length >= 3;
                const disabled = isPrimary || limitReached;
                return (
                  <button
                    key={pos}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleToggleSecondary(pos)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      isPrimary
                        ? "bg-slate-950/50 text-slate-600 border-slate-800/70 cursor-not-allowed line-through"
                        : isSelected
                        ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                        : limitReached
                        ? "bg-slate-950/50 text-slate-600 border-slate-800/70 cursor-not-allowed"
                        : "bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700"
                    }`}
                  >
                    {POSITION_LABELS[pos]} ({pos})
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1.5">
              Рабочая нога
            </label>
            <select
              value={preferredFoot}
              onChange={(e) => setPreferredFoot(e.target.value as PreferredFoot | "")}
              className="w-full sm:w-64 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500 transition"
            >
              {FOOT_OPTIONS.map((opt) => (
                <option key={opt.value || "none"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Coach Profile */}
        <div className="pt-4 border-t border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-purple-400" />
            <h4 className="text-sm font-bold text-white">Профиль тренера (опционально)</h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                Специализация
              </label>
              <input
                type="text"
                value={coachSpecialization}
                onChange={(e) => setCoachSpecialization(e.target.value)}
                maxLength={120}
                placeholder="Например, тактика 5х5 или вратари"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                Опыт (лет)
              </label>
              <input
                type="number"
                min={0}
                max={80}
                step={1}
                value={coachExperienceYears}
                onChange={(e) => setCoachExperienceYears(e.target.value)}
                placeholder="0"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1.5">
              О тренерском опыте
            </label>
            <textarea
              value={coachBio}
              onChange={(e) => setCoachBio(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Достижения, лицензии или формат тренировок..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition resize-y"
            />
          </div>
        </div>

        {/* DM Notifications Toggle */}
        <div className="pt-4 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setNotifyDmGames((prev) => !prev)}
            className={`w-full p-3.5 rounded-2xl border text-left transition flex items-center justify-between gap-3 ${
              notifyDmGames
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-100"
                : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700"
            }`}
          >
            <div className="flex items-start gap-2.5">
              <Bell
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  notifyDmGames ? "text-emerald-400" : "text-slate-500"
                }`}
              />
              <div>
                <p className="text-xs font-semibold">
                  Получать карточки игр клубов и уведомления в ЛС бота
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Бот будет присылать новые игры ваших клубов и обновления статуса в личные сообщения Telegram.
                </p>
              </div>
            </div>
            <span
              className={`w-10 h-5 rounded-full p-0.5 transition shrink-0 flex items-center ${
                notifyDmGames ? "bg-emerald-500 justify-end" : "bg-slate-700 justify-start"
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
            </span>
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition inline-flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            {savingProfile ? "Сохранение..." : "Сохранить профиль"}
          </button>
        </div>
      </form>

      {/* Section 2: Auth Providers & Account Linking */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-5">
        <div className="flex items-center gap-2">
          <Link2 className="w-5 h-5 text-sky-400" />
          <h3 className="text-base font-bold text-white">Способы входа и привязка аккаунтов</h3>
        </div>

        {linkError && (
          <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{linkError}</span>
          </div>
        )}

        {linkNotice && (
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{linkNotice}</span>
          </div>
        )}

        {/* 1. Telegram */}
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <MessageCircle className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-bold text-white">Telegram</p>
                  {user.providers.telegram ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                      Подключён
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 font-semibold">
                      Не подключён
                    </span>
                  )}
                </div>
                {user.providers.telegram && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {user.telegram_username
                      ? `@${user.telegram_username}`
                      : `Telegram ID: ${user.telegram_id}`}
                  </p>
                )}
              </div>
            </div>

            {user.providers.telegram ? (
              <button
                type="button"
                onClick={() => handleUnlinkProvider("telegram")}
                disabled={tgBusy || isSoleLoginMethod}
                title={
                  isSoleLoginMethod
                    ? "Нельзя отвязать единственный способ входа"
                    : "Отвязать Telegram"
                }
                className="px-3 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed border border-red-500/20 text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 transition self-start sm:self-auto"
              >
                <Unlink className="w-3.5 h-3.5" />
                {tgBusy ? "Отвязываем..." : "Отвязать Telegram"}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartTelegramLink}
                disabled={tgBusy}
                className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition self-start sm:self-auto"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {tgBusy ? "Генерация ссылки..." : "Подключить Telegram"}
              </button>
            )}
          </div>

          {user.providers.telegram && (
            <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              {user.bot_started ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Бот активен — ЛС-уведомления работают
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Нажмите Start в боте для ЛС-уведомлений
                  </span>
                  {bot_username && (
                    <a
                      href={`https://t.me/${bot_username}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] font-semibold transition"
                    >
                      Открыть @{bot_username}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={handleRefreshLinkStatus}
                    disabled={checkingRefresh}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold transition"
                  >
                    <RefreshCw className={`w-3 h-3 ${checkingRefresh ? "animate-spin" : ""}`} />
                    Проверить
                  </button>
                </div>
              )}
            </div>
          )}

          {!user.providers.telegram && tgDeepLink && (
            <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25 space-y-2.5">
              <p className="text-xs text-sky-200 leading-relaxed">
                Перейдите по ссылке в Telegram и нажмите <strong>Start</strong> в боте, затем нажмите «Я подключил — обновить».
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={tgDeepLink}
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-200"
                />
                <button
                  type="button"
                  onClick={handleCopyDeepLink}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition"
                >
                  {tgCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Скопировано
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Копия
                    </>
                  )}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={tgDeepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  Открыть в Telegram
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={handleRefreshLinkStatus}
                  disabled={checkingRefresh}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingRefresh ? "animate-spin" : ""}`} />
                  Я подключил — обновить
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 2. Email & Password */}
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Mail className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-bold text-white">Email и пароль</p>
                  {user.email ? (
                    user.email_verified ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                        Подтверждён
                      </span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                        Не подтверждён
                      </span>
                    )
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 font-semibold">
                      Не привязан
                    </span>
                  )}
                </div>
                {user.email && (
                  <p className="text-[11px] text-slate-400 mt-0.5">{user.email}</p>
                )}
              </div>
            </div>

            {user.email && !user.email_verified && (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resendBusy}
                className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 border border-amber-500/30 text-amber-300 text-xs font-semibold transition self-start sm:self-auto"
              >
                {resendBusy ? "Отправка..." : "Отправить письмо повторно"}
              </button>
            )}
          </div>

          {!user.providers.email && (
            <form
              onSubmit={handleLinkEmail}
              className="pt-3 border-t border-slate-800/80 space-y-3"
            >
              <p className="text-[11px] font-semibold text-slate-300">
                Привязать Email и пароль
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="email"
                  value={linkEmailValue}
                  onChange={(e) => setLinkEmailValue(e.target.value)}
                  placeholder="name@example.com"
                  required
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
                />
                <input
                  type="password"
                  value={linkPasswordValue}
                  onChange={(e) => setLinkPasswordValue(e.target.value)}
                  placeholder="Пароль (мин. 8 символов)"
                  minLength={8}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
                />
              </div>
              <button
                type="submit"
                disabled={emailBusy}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold transition"
              >
                {emailBusy ? "Привязываем..." : "Привязать Email"}
              </button>
            </form>
          )}
        </div>

        {/* 3. Google */}
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Shield className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-bold text-white">Google</p>
                  {user.providers.google ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                      Подключён
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 font-semibold">
                      Не подключён
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Быстрый вход в личный кабинет в один клик через Google-аккаунт.
                </p>
              </div>
            </div>

            {user.providers.google && (
              <button
                type="button"
                onClick={() => handleUnlinkProvider("google")}
                disabled={googleBusy || isSoleLoginMethod}
                title={
                  isSoleLoginMethod
                    ? "Нельзя отвязать единственный способ входа"
                    : "Отвязать Google"
                }
                className="px-3 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed border border-red-500/20 text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 transition self-start sm:self-auto"
              >
                <Unlink className="w-3.5 h-3.5" />
                {googleBusy ? "Отвязываем..." : "Отвязать Google"}
              </button>
            )}
          </div>

          {!user.providers.google && (
            <div className="pt-2 border-t border-slate-800/80">
              {showGoogleLink ? (
                <div className="flex flex-col items-start gap-2">
                  <div
                    ref={googleLinkBtnRef}
                    className={`min-h-[38px] ${
                      googleBusy ? "opacity-60 pointer-events-none" : ""
                    }`}
                  />
                  {googleBusy && (
                    <p className="text-[11px] text-slate-400">Привязываем Google-аккаунт...</p>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Google OAuth не настроен для этого окружения.
                </p>
              )}
            </div>
          )}
        </div>

        {isSoleLoginMethod && (
          <p className="text-[11px] text-slate-500">
            Чтобы отвязать текущий способ входа, сначала привяжите хотя бы ещё один (Telegram, Email или Google).
          </p>
        )}
      </div>
    </div>
  );
}
