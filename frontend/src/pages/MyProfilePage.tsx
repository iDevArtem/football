import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Award,
  Check,
  ChevronRight,
  ClipboardList,
  Copy,
  Crown,
  ExternalLink,
  Footprints,
  Globe,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Trash2,
  Trophy,
} from "lucide-react";
import { ApiError, apiRequest } from "../api/client";
import { CoachCard } from "../components/CoachCard";
import { EmailVerifyTrigger } from "../components/EmailVerifyTrigger";
import { PlayerShieldCard } from "../components/PlayerShieldCard";
import { TacticalPitchSvg } from "../components/TacticalPitchSvg";
import { PlayerRatingTeaser } from "../components/teasers/PlayerRatingTeaser";
import {
  Badge,
  FOOT_LABELS,
  POSITION_LABELS,
  PositionBadge,
  RoleBadge,
} from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { ImageUploadField } from "../components/ui/ImageUploadField";
import { isStandalonePwa, openTelegramLink } from "../utils/pwa";
import { ModalSheet } from "../components/ui/ModalSheet";
import { PlayerAvatar } from "../components/ui/PlayerAvatar";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import { useTelegram } from "../hooks/useTelegram";
import type {
  ClubSummary,
  GameSummary,
  PositionCode,
  PreferredFoot,
  User,
} from "../types/domain";
import { formatAuthError } from "../utils/authErrors";
import { copyToClipboard } from "../utils/clipboard";

type ProfileTab = "player" | "coach" | "account" | "personal" | "rating";
type EditModalMode = "edit" | "position" | null;
type UnlinkProvider = "telegram" | "google" | "email" | null;

const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]{1,30}[a-z0-9]$/i;

const PROFILE_TABS: ReadonlyArray<{ key: ProfileTab; label: string }> = [
  { key: "player", label: "Игрок" },
  { key: "coach", label: "Тренер" },
  { key: "account", label: "Доступ и уведомления" },
  { key: "personal", label: "Реквизиты и поле" },
  { key: "rating", label: "Рейтинг · Этап 2" },
];

function isProfileTab(value: string | null): value is ProfileTab {
  return (
    value === "player" ||
    value === "coach" ||
    value === "account" ||
    value === "personal" ||
    value === "rating"
  );
}

const ALL_POSITIONS: PositionCode[] = ["GK", "DEF", "MID", "FWD"];

const FOOT_OPTIONS: ReadonlyArray<{ value: PreferredFoot | ""; label: string }> =
  [
    { value: "", label: "Не указана" },
    { value: "right", label: "Правая" },
    { value: "left", label: "Левая" },
    { value: "both", label: "Обе" },
  ];

function formatCardInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 19);
  return (digits.match(/.{1,4}/g) || []).join(" ");
}

function getErrorMessage(err: unknown, fallback: string): string {
  return formatAuthError(err, fallback);
}

export function MyProfilePage() {
  const { user, refreshUser, logout } = useAuth();
  const {
    bot_username,
    google_client_id,
    providers: appProviders,
    loaded: configLoaded,
  } = useAppConfig();
  const { isTma, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const { selectedCity, setSelectedCity, availableCities, registerCities } =
    useCityFilter();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<ProfileTab>(() =>
    isProfileTab(tabParam) ? tabParam : "player"
  );

  useEffect(() => {
    setActiveTab(isProfileTab(tabParam) ? tabParam : "player");
  }, [tabParam]);

  const handleSelectTab = (nextTab: ProfileTab) => {
    setActiveTab(nextTab);
    if (searchParams.has("tab")) {
      const nextParams = new URLSearchParams(searchParams);
      if (nextTab === "player") {
        nextParams.delete("tab");
      } else {
        nextParams.set("tab", nextTab);
      }
      setSearchParams(nextParams, { replace: true });
    }
  };
  const [myProfile, setMyProfile] = useState<User | null>(user);
  const [clubs, setClubs] = useState<ClubSummary[]>([]);

  // Player Edit Modal state
  const [editModalMode, setEditModalMode] = useState<EditModalMode>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editAvatarUrl, setEditAvatarUrl] = useState("");
  const [editPrimaryPosition, setEditPrimaryPosition] = useState<
    PositionCode | ""
  >("");
  const [editSecondaryPositions, setEditSecondaryPositions] = useState<
    PositionCode[]
  >([]);
  const [editPreferredFoot, setEditPreferredFoot] = useState<
    PreferredFoot | ""
  >("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Coach Tab state
  const [coachSpecialization, setCoachSpecialization] = useState("");
  const [coachExperienceYears, setCoachExperienceYears] = useState("");
  const [coachBio, setCoachBio] = useState("");
  const [coachError, setCoachError] = useState<string | null>(null);
  const [savingCoach, setSavingCoach] = useState(false);
  const [removeCoachModalOpen, setRemoveCoachModalOpen] = useState(false);

  // Account & Notifications Tab state
  const [notifyDmGames, setNotifyDmGames] = useState(
    user?.notify_dm_games ?? true
  );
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
  const [changePasswordError, setChangePasswordError] = useState<string | null>(
    null
  );

  // Confirm modals for Account tab
  const [unlinkProviderTarget, setUnlinkProviderTarget] =
    useState<UnlinkProvider>(null);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);

  // Personal (Payment & Home Field) Tab state
  const [paymentCard, setPaymentCard] = useState("");
  const [paymentRecipient, setPaymentRecipient] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [savingPayment, setSavingPayment] = useState(false);

  const [locTitle, setLocTitle] = useState("");
  const [locAddress, setLocAddress] = useState("");
  const [locLat, setLocLat] = useState("");
  const [locLng, setLocLng] = useState("");
  const [locationError, setLocationError] = useState<string | null>(null);
  const [savingLocation, setSavingLocation] = useState(false);

  const applyProfileToForms = (data: User) => {
    setMyProfile(data);
    setCoachSpecialization(data.coach_profile?.specialization || "");
    setCoachExperienceYears(
      data.coach_profile?.experience_years !== null &&
        data.coach_profile?.experience_years !== undefined
        ? String(data.coach_profile.experience_years)
        : ""
    );
    setCoachBio(data.coach_profile?.bio || "");
    setNotifyDmGames(Boolean(data.notify_dm_games));
    setPaymentCard(
      data.default_payment_details?.card_number
        ? formatCardInput(data.default_payment_details.card_number)
        : ""
    );
    setPaymentRecipient(data.default_payment_details?.recipient || "");
    setLocTitle(data.default_location?.title || "");
    setLocAddress(data.default_location?.address || "");
    setLocLat(
      data.default_location?.latitude != null
        ? String(data.default_location.latitude)
        : ""
    );
    setLocLng(
      data.default_location?.longitude != null
        ? String(data.default_location.longitude)
        : ""
    );
    if (data.email && !linkEmailValue) {
      setLinkEmailValue(data.email);
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      apiRequest<User>("/users/me/profile"),
      apiRequest<ClubSummary[]>("/clubs/my"),
    ]).then(([profileRes, clubsRes]) => {
      if (cancelled) return;
      if (profileRes.status === "fulfilled") {
        applyProfileToForms(profileRes.value);
        registerCities([profileRes.value.city]);
      } else if (user) {
        applyProfileToForms(user);
        registerCities([user.city]);
      }
      if (clubsRes.status === "fulfilled" && Array.isArray(clubsRes.value)) {
        setClubs(clubsRes.value);
        registerCities(clubsRes.value.map((c) => c.city));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [registerCities]);

  useEffect(() => {
    if (activeTab !== "account" || availableCities.length > 0) {
      return;
    }
    let cancelled = false;
    Promise.allSettled([
      apiRequest<GameSummary[]>("/games/public"),
      apiRequest<ClubSummary[]>("/clubs?limit=100"),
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
  }, [activeTab, availableCities.length, registerCities]);

  const cityOptions = useMemo(() => {
    const unique = new Set<string>([ALL_CITIES, ...availableCities]);
    if (selectedCity && selectedCity !== ALL_CITIES) {
      unique.add(selectedCity);
    }
    return Array.from(unique);
  }, [availableCities, selectedCity]);

  useEffect(() => {
    if (!user) return;
    setMyProfile((prev) => (prev ? { ...prev, ...user } : user));
    setNotifyDmGames(Boolean(user.notify_dm_games));
  }, [user]);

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
            setGoogleModalError(
              getErrorMessage(err, "Не удалось привязать Google")
            );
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
        width: 280,
      });
    };

    if ((window as any).google?.accounts?.id) {
      renderButton();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.getElementById(
      "google-gsi-script"
    ) as HTMLScriptElement | null;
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
  }, [
    googleLinkModalOpen,
    canLinkGoogle,
    google_client_id,
    refreshUser,
    hapticNotification,
    toast,
  ]);

  // Telegram Login Widget fallback inside Telegram Link Modal
  useEffect(() => {
    if (
      !tgLinkModalOpen ||
      !cleanBotUsername ||
      isTma ||
      !tgWidgetRef.current
    ) {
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
        setTgModalError(
          getErrorMessage(err, "Не удалось подключить Telegram через виджет")
        );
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
  }, [
    tgLinkModalOpen,
    cleanBotUsername,
    isTma,
    refreshUser,
    hapticNotification,
    toast,
  ]);

  if (!user) return null;

  const profile = myProfile ?? user;
  const displayName =
    profile.display_name ||
    [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
    "Игрок";
  const primaryPosition = profile.player_profile?.primary_position || null;
  const secondaryPositions = (
    profile.player_profile?.secondary_positions || []
  ).filter((pos) => pos !== primaryPosition);
  const foot = profile.player_profile?.preferred_foot || null;

  const activeClubs = clubs.filter(
    (c) => (c.my_status ?? c.status) === "active"
  );
  const primaryClub = activeClubs[0] ?? null;
  const primaryClubRoles = primaryClub
    ? primaryClub.my_roles?.length
      ? primaryClub.my_roles
      : primaryClub.roles
    : null;

  const hasUnverifiedEmail = Boolean(user.email && !user.email_verified);
  const hasPasswordLogin = Boolean(
    user.providers.password && (user.username || user.email)
  );
  const linkedMethodsCount = [
    hasPasswordLogin,
    user.providers.google,
    user.providers.telegram,
  ].filter(Boolean).length;
  const isSoleLoginMethod = linkedMethodsCount <= 1;
  const canUnlinkEmail = Boolean(
    user.email &&
      (user.username || user.providers.telegram || user.providers.google)
  );

  const hasSavedCoach = Boolean(
    profile.coach_profile?.specialization ||
      (profile.coach_profile?.experience_years !== null &&
        profile.coach_profile?.experience_years !== undefined) ||
      profile.coach_profile?.bio
  );

  // Handlers: Player edit modal
  const openProfileModal = (mode: Exclude<EditModalMode, null>) => {
    const curPrimary = profile.player_profile?.primary_position || "";
    setEditDisplayName(profile.display_name || displayName);
    setEditCity(profile.city || "");
    setEditBio(profile.bio || "");
    setEditAvatarUrl(profile.avatar_url || "");
    setEditPrimaryPosition(curPrimary);
    setEditSecondaryPositions(
      (profile.player_profile?.secondary_positions || [])
        .filter((p) => p !== curPrimary)
        .slice(0, 3)
    );
    setEditPreferredFoot(profile.player_profile?.preferred_foot || "");
    setEditError(null);
    setEditModalMode(mode);
  };

  const handleSelectEditPrimary = (pos: PositionCode | "") => {
    setEditPrimaryPosition(pos);
    if (pos) {
      setEditSecondaryPositions((prev) => prev.filter((item) => item !== pos));
    }
  };

  const handleToggleEditSecondary = (pos: PositionCode) => {
    if (pos === editPrimaryPosition) return;
    setEditSecondaryPositions((prev) => {
      if (prev.includes(pos)) {
        return prev.filter((item) => item !== pos);
      }
      if (prev.length >= 3) {
        return prev;
      }
      return [...prev, pos];
    });
  };

  const handleSaveProfileModal = async (e: FormEvent) => {
    e.preventDefault();
    setEditError(null);

    if (editModalMode === "edit" && !editDisplayName.trim()) {
      setEditError("Введите имя игрока");
      toast("Введите имя игрока");
      return;
    }

    if (editModalMode === "position" && !editPrimaryPosition) {
      setEditError("Выберите основную позицию");
      toast("Выберите основную позицию");
      return;
    }

    const payload: Record<string, unknown> = {
      player_profile: {
        primary_position: editPrimaryPosition || null,
        secondary_positions: editSecondaryPositions
          .filter((p) => p !== editPrimaryPosition)
          .slice(0, 3),
        preferred_foot: editPreferredFoot || null,
      },
    };

    if (editModalMode === "edit") {
      payload.display_name = editDisplayName.trim();
      payload.city = editCity.trim() || null;
      payload.bio = editBio.trim() || null;
      payload.avatar_url = editAvatarUrl.trim() || null;
    }

    setSavingEdit(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      applyProfileToForms(updated);
      await refreshUser();
      hapticNotification("success");
      setEditModalMode(null);
      toast("Профиль сохранён");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = getErrorMessage(err, "Не удалось сохранить профиль");
      setEditError(msg);
      toast(msg);
    } finally {
      setSavingEdit(false);
    }
  };

  // Handlers: Coach tab
  const parsedCoachYearsLive = (() => {
    const trimmed = coachExperienceYears.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 0 || n > 80) return null;
    return n;
  })();

  const handleSaveCoach = async (e: FormEvent) => {
    e.preventDefault();
    setCoachError(null);

    const spec = coachSpecialization.trim();
    if (!spec) {
      setCoachError("Укажите специализацию тренера");
      return;
    }

    const yearsRaw = coachExperienceYears.trim();
    const parsedExp = Number(yearsRaw);
    if (!yearsRaw || !Number.isInteger(parsedExp) || parsedExp < 0 || parsedExp > 80) {
      setCoachError("Стаж должен быть целым числом от 0 до 80 лет");
      return;
    }

    setSavingCoach(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          coach_profile: {
            specialization: spec,
            experience_years: parsedExp,
            bio: coachBio.trim() || null,
          },
        }),
      });
      applyProfileToForms(updated);
      await refreshUser();
      hapticNotification("success");
      toast("Данные тренера сохранены");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = getErrorMessage(err, "Не удалось сохранить данные тренера");
      setCoachError(msg);
      toast(msg);
    } finally {
      setSavingCoach(false);
    }
  };

  const handleRemoveCoach = async () => {
    setSavingCoach(true);
    setCoachError(null);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          coach_profile: {
            specialization: null,
            experience_years: null,
            bio: null,
          },
        }),
      });
      applyProfileToForms(updated);
      await refreshUser();
      hapticNotification("success");
      setRemoveCoachModalOpen(false);
      toast("Блок тренера удалён");
    } catch (err: unknown) {
      hapticNotification("error");
      toast(getErrorMessage(err, "Не удалось удалить блок тренера"));
    } finally {
      setSavingCoach(false);
    }
  };

  // Handlers: Account & Notifications tab
  const openTelegramLinkModal = async () => {
    setTgLinkModalOpen(true);
    setTgDeepLink(null);
    setTgModalError(null);
    setTgCopied(false);
    setTgBusy(true);
    try {
      const res = await apiRequest<{ deep_link: string; expires_in: number }>(
        "/auth/link/telegram-token",
        { method: "POST" }
      );
      setTgDeepLink(res.deep_link);
    } catch (err: unknown) {
      setTgModalError(
        getErrorMessage(err, "Не удалось создать ссылку для подключения Telegram")
      );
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
    if (
      !cleanUsername ||
      cleanUsername.includes("@") ||
      cleanUsername.includes("..") ||
      !USERNAME_RE.test(cleanUsername)
    ) {
      setLoginModalError(
        "Логин: от 3 до 32 символов, латиница, цифры, _ . - (начинается и заканчивается буквой или цифрой)"
      );
      return;
    }
    if (!user.providers.password && linkLoginPasswordValue.length < 8) {
      setLoginModalError("Пароль должен содержать минимум 8 символов");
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
      const res = await apiRequest<{ ok: boolean; user?: User }>(
        "/auth/link/email",
        {
          method: "POST",
          body: JSON.stringify({
            email: trimmedEmail,
          }),
        }
      );
      await refreshUser();
      hapticNotification("success");
      setEmailLinkModalOpen(false);
      toast(
        res?.user?.email_verified
          ? "Почта сохранена"
          : "Почта сохранена. Проверьте письмо для подтверждения."
      );
    } catch (err: unknown) {
      hapticNotification("error");
      setEmailModalError(
        getErrorMessage(err, "Не удалось привязать электронную почту")
      );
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
    if (newPasswordValue.length < 8) {
      setChangePasswordError("Новый пароль должен содержать минимум 8 символов");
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
      setChangePasswordError(
        getErrorMessage(err, "Не удалось сменить пароль")
      );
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
      toast(msg);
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
        toast(msg);
      } else {
        const msg = getErrorMessage(
          err,
          "Не удалось отправить письмо повторно"
        );
        setLinkError(msg);
        toast(msg);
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
      applyProfileToForms(updated);
      await refreshUser();
      hapticNotification("success");
      toast(nextValue ? "Уведомления включены" : "Уведомления выключены");
    } catch (err: unknown) {
      setNotifyDmGames(!nextValue);
      hapticNotification("error");
      toast(getErrorMessage(err, "Не удалось обновить настройки уведомлений"));
    } finally {
      setSavingNotify(false);
    }
  };

  const handleConfirmLogout = () => {
    setLogoutModalOpen(false);
    logout();
    navigate("/login");
  };

  // Handlers: Personal (Payment & Home Field) tab
  const handleSavePayment = async (e: FormEvent) => {
    e.preventDefault();
    setPaymentError(null);

    const cleanCard = paymentCard.replace(/[\s-]/g, "");
    const trimmedRecipient = paymentRecipient.trim();

    if (cleanCard && !/^\d{13,19}$/.test(cleanCard)) {
      setPaymentError("Введите от 13 до 19 цифр номера карты");
      return;
    }
    if (Boolean(cleanCard) !== Boolean(trimmedRecipient)) {
      setPaymentError("Укажите и номер карты, и получателя");
      return;
    }

    const formattedCard = cleanCard ? formatCardInput(cleanCard) : "";
    setSavingPayment(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          default_payment_details: {
            card_number: formattedCard,
            recipient: trimmedRecipient,
          },
        }),
      });
      applyProfileToForms(updated);
      await refreshUser();
      hapticNotification("success");
      toast(formattedCard ? "Реквизиты сохранены" : "Реквизиты удалены");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = getErrorMessage(err, "Не удалось сохранить реквизиты");
      setPaymentError(msg);
      toast(msg);
    } finally {
      setSavingPayment(false);
    }
  };

  const saveLocationPayload = async (
    payload: {
      title: string;
      address: string;
      latitude: number;
      longitude: number;
    } | null
  ) => {
    setSavingLocation(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({ default_location: payload }),
      });
      applyProfileToForms(updated);
      await refreshUser();
      hapticNotification("success");
      toast(payload ? "Локация сохранена" : "Локация удалена");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg = getErrorMessage(err, "Не удалось сохранить локацию");
      setLocationError(msg);
      toast(msg);
    } finally {
      setSavingLocation(false);
    }
  };

  const handleSaveLocation = async (e: FormEvent) => {
    e.preventDefault();
    setLocationError(null);

    const title = locTitle.trim();
    const address = locAddress.trim();
    const latRaw = locLat.trim();
    const lngRaw = locLng.trim();
    const hasAny = Boolean(title || address || latRaw || lngRaw);

    if (!hasAny) {
      await saveLocationPayload(null);
      return;
    }

    if (!latRaw || !lngRaw) {
      setLocationError(
        "Укажите широту и долготу поля или очистите все поля локации"
      );
      return;
    }

    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      setLocationError(
        "Некорректные координаты поля (широта -90..90, долгота -180..180)"
      );
      return;
    }

    await saveLocationPayload({
      title,
      address,
      latitude: lat,
      longitude: lng,
    });
  };

  const handleClearLocation = async () => {
    setLocationError(null);
    await saveLocationPayload(null);
  };

  const hasAnyLocField = Boolean(
    locTitle.trim() || locAddress.trim() || locLat.trim() || locLng.trim()
  );

  const isSubSettingsTab =
    activeTab === "coach" ||
    activeTab === "account" ||
    activeTab === "personal" ||
    activeTab === "rating";

  return (
    <div className="stack pl-page pl-arena">
      {isSubSettingsTab ? (
        <>
          <div className="pl-subview-bar">
            <button
              type="button"
              className="btn secondary"
              onClick={() => handleSelectTab("player")}
            >
              <ArrowLeft size={16} strokeWidth={2} className="i" aria-hidden="true" />
              <span>В профиль</span>
            </button>
            <EmailVerifyTrigger />
          </div>

          <div className="pl-sec-div">
            <span className="pl-slashes">//</span>
            <h2>
              {activeTab === "coach"
                ? "ПРОФИЛЬ ТРЕНЕРА"
                : activeTab === "account"
                  ? "ДОСТУП И УВЕДОМЛЕНИЯ"
                  : activeTab === "personal"
                    ? "РЕКВИЗИТЫ И ПОЛЕ"
                    : "РЕЙТИНГ ИГРОКА"}
            </h2>
            <i aria-hidden="true" />
          </div>

          <nav className="tabs" aria-label="Дополнительные разделы профиля">
            {PROFILE_TABS.filter((t) => t.key !== "player").map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={`btn ${activeTab === tab.key ? "active" : "ghost"}`}
                onClick={() => handleSelectTab(tab.key)}
              >
                {tab.label}
                {tab.key === "account" && hasUnverifiedEmail ? (
                  <span className="verifyDotInline" aria-hidden="true" />
                ) : null}
              </button>
            ))}
          </nav>
        </>
      ) : (
        <div className="pl-arena-grid">
          <div className="pl-arena-left">
            <section className="pl-hero-stage" aria-label="Карточка профиля">
              <div className="pl-arena-topbar">
                <span aria-hidden="true" />
                <h1 className="pl-arena-title">
                  <span className="pl-slashes">//</span>
                  <span>МОЙ</span>
                  <em>ПРОФИЛЬ</em>
                </h1>
                <EmailVerifyTrigger />
              </div>

              <PlayerShieldCard
                name={displayName}
                avatarUrl={profile.avatar_url}
                primaryPosition={primaryPosition}
                secondaryPositions={secondaryPositions}
                preferredFoot={foot}
                city={profile.city}
                club={
                  primaryClub
                    ? {
                        id: primaryClub.id,
                        name: primaryClub.name,
                        logoUrl: primaryClub.logo_url,
                      }
                    : null
                }
                roles={primaryClubRoles}
              />
            </section>

            <div className="pl-arena-actions">
              <button
                type="button"
                className="pl-skew-btn is-gold"
                onClick={() => openProfileModal("edit")}
              >
                <span>
                  <Pencil size={15} strokeWidth={2.2} aria-hidden="true" />
                  <span>РЕДАКТИРОВАТЬ</span>
                </span>
              </button>

              <button
                type="button"
                className="pl-skew-btn is-dark"
                onClick={() => handleSelectTab("account")}
              >
                <span>
                  <Settings size={17} strokeWidth={2} aria-hidden="true" />
                  <span>Доступ и уведомления</span>
                  {hasUnverifiedEmail ? (
                    <span className="verifyDotInline" aria-hidden="true" />
                  ) : null}
                </span>
              </button>
            </div>
          </div>

          <div className="pl-arena-right">
            <section className="pl-pitch-block" aria-label="На поле">
                  <div className="pl-sec-div">
                    <span className="pl-slashes">//</span>
                    <h2>НА ПОЛЕ</h2>
                    <i aria-hidden="true" />
                    {!primaryPosition ? (
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ padding: "5px 10px", minHeight: 32, fontSize: 12 }}
                        onClick={() => openProfileModal("position")}
                      >
                        <Plus size={14} strokeWidth={2} className="i" aria-hidden="true" />
                        Амплуа
                      </button>
                    ) : null}
                  </div>

                  <div className="pl-pitch-row">
                    <TacticalPitchSvg
                      primaryPosition={primaryPosition}
                      secondaryPositions={secondaryPositions}
                    />
                    <dl className="pl-stats-dl">
                      <div className="pl-stat-item">
                        <dt>Основная позиция</dt>
                        <dd>
                          {primaryPosition ? (
                            <>
                              <span className="pl-pos-chip is-primary">
                                <span>{primaryPosition}</span>
                              </span>
                              <span>{POSITION_LABELS[primaryPosition]}</span>
                            </>
                          ) : (
                            <span className="muted">Не указана</span>
                          )}
                        </dd>
                      </div>

                      <div className="pl-stat-item">
                        <dt>Другие позиции</dt>
                        <dd>
                          {secondaryPositions.length > 0 ? (
                            secondaryPositions.map((pos) => (
                              <span key={pos} className="row" style={{ gap: 6 }}>
                                <span className="pl-pos-chip is-secondary">
                                  <span>{pos}</span>
                                </span>
                                {secondaryPositions.length === 1 ? (
                                  <span>{POSITION_LABELS[pos]}</span>
                                ) : null}
                              </span>
                            ))
                          ) : (
                            <span className="muted">Не указаны</span>
                          )}
                        </dd>
                      </div>

                      <div className="pl-stat-item">
                        <dt>Рабочая нога</dt>
                        <dd>
                          <Footprints
                            size={16}
                            strokeWidth={2}
                            className="i"
                            aria-hidden="true"
                          />
                          <span>
                            {foot ? FOOT_LABELS[foot] || foot : "Не указана"}
                          </span>
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="pl-bio-line">
                    <span className="pl-bio-key">О себе</span>
                    <span className="pl-bio-sep" aria-hidden="true">
                      |
                    </span>
                    <span className="pl-bio-val">
                      {profile.bio?.trim() || "Пока нет описания."}
                    </span>
                  </div>
                </section>

                <CoachCard
                  specialization={profile.coach_profile?.specialization}
                  experienceYears={profile.coach_profile?.experience_years}
                  bio={profile.coach_profile?.bio}
                />

                <section className="pl-clubs-list" aria-label="Мои клубы">
                  <div className="pl-sec-div">
                    <span className="pl-slashes">//</span>
                    <h2>МОИ КЛУБЫ</h2>
                    <i aria-hidden="true" />
                  </div>

                  {activeClubs.length > 0 ? (
                    activeClubs.map((club) => {
                      const roles = club.my_roles?.length
                        ? club.my_roles
                        : club.roles || [];
                      return (
                        <Link
                          key={club.id}
                          to={`/cabinet/clubs/${club.id}`}
                          className="pl-club-card"
                        >
                          <ClubCrest
                            clubId={club.id}
                            name={club.name}
                            logoUrl={club.logo_url}
                            size={40}
                          />
                          <span className="pl-club-meta">
                            <b>{club.name}</b>
                            <span>{club.city?.trim() || "Город не указан"}</span>
                          </span>
                          <span className="pl-club-right">
                            {roles.map((role) =>
                              role === "owner" ? (
                                <span key={role} className="pl-role-pill is-owner">
                                  <Crown size={11} strokeWidth={2.2} aria-hidden="true" />
                                  <span>Владелец</span>
                                </span>
                              ) : role === "player" ? (
                                <span key={role} className="pl-role-pill is-player">
                                  <span>Игрок</span>
                                </span>
                              ) : (
                                <RoleBadge key={role} role={role} />
                              )
                            )}
                            <ChevronRight
                              size={18}
                              strokeWidth={2.2}
                              className="pl-club-chevron"
                              aria-hidden="true"
                            />
                          </span>
                        </Link>
                      );
                    })
                  ) : (
                    <div className="row between wrap" style={{ gap: 10 }}>
                      <p className="muted" style={{ margin: 0 }}>
                        Вы ещё не состоите в клубе.
                      </p>
                      <Link to="/clubs" className="btn secondary">
                        <Search
                          size={16}
                          strokeWidth={1.85}
                          className="i"
                          aria-hidden="true"
                        />
                        Найти клуб
                      </Link>
                    </div>
                  )}

                  <div className="pl-more-links">
                    <button
                      type="button"
                      className="pl-more-row"
                      onClick={() => handleSelectTab("coach")}
                    >
                      <span className="row" style={{ gap: 6 }}>
                        <Award size={14} strokeWidth={2} aria-hidden="true" />
                        <span>Тренер</span>
                      </span>
                      <ChevronRight size={16} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="pl-more-row"
                      onClick={() => handleSelectTab("personal")}
                    >
                      <span>Реквизиты и поле</span>
                      <ChevronRight size={16} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="pl-more-row"
                      onClick={() => handleSelectTab("rating")}
                    >
                      <span className="row" style={{ gap: 6 }}>
                        <Trophy size={14} strokeWidth={2} aria-hidden="true" />
                        <span>Рейтинг · Этап 2</span>
                      </span>
                      <ChevronRight size={16} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </div>
                </section>
          </div>
        </div>
      )}

      {activeTab === "coach" ? (
        <div className="pl-split">
          <form
            id="pl-coaching"
            className="panel stack"
            onSubmit={handleSaveCoach}
          >
            <h2>Данные тренера</h2>
            <label className="field">
              Специализация
              <input
                type="text"
                name="specialty"
                value={coachSpecialization}
                onChange={(e) => setCoachSpecialization(e.target.value)}
                maxLength={120}
                required
                placeholder="Футзал, тактика"
                disabled={savingCoach}
              />
            </label>
            <label className="field">
              Стаж в годах
              <input
                type="number"
                name="years"
                value={coachExperienceYears}
                onChange={(e) => setCoachExperienceYears(e.target.value)}
                min={0}
                max={80}
                step={1}
                required
                placeholder="5"
                disabled={savingCoach}
              />
            </label>
            <label className="field">
              О тренировках
              <textarea
                name="bio"
                rows={3}
                value={coachBio}
                onChange={(e) => setCoachBio(e.target.value)}
                maxLength={1000}
                placeholder="С кем вы работаете и как проходят занятия?"
                disabled={savingCoach}
              />
            </label>
            {coachError ? (
              <small className="red" role="alert">
                {coachError}
              </small>
            ) : null}
            <div className="row wrap">
              <button
                type="submit"
                className="btn primary"
                disabled={savingCoach}
              >
                <Check
                  size={17}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                {savingCoach ? "Сохранение..." : "Сохранить"}
              </button>
              {hasSavedCoach ? (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setRemoveCoachModalOpen(true)}
                  disabled={savingCoach}
                >
                  <Trash2
                    size={17}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  Удалить блок
                </button>
              ) : null}
            </div>
          </form>

          <div className="stack">
            {coachSpecialization.trim() ||
            parsedCoachYearsLive !== null ||
            coachBio.trim() ? (
              <CoachCard
                specialization={coachSpecialization.trim() || null}
                experienceYears={parsedCoachYearsLive}
                bio={coachBio.trim() || null}
              />
            ) : (
              <section className="panel pl-coach">
                <ClipboardList
                  size={33}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <h2>Профиль тренера</h2>
                <p className="pl-text">
                  Укажите специализацию и стаж, чтобы одноклубники видели ваш
                  опыт в карточке игрока.
                </p>
              </section>
            )}
          </div>
        </div>
      ) : null}

      {activeTab === "account" ? (
        <div className="pl-split">
          <section className="panel stack">
            <div className="row between wrap">
              <h2>Вход и восстановление</h2>
              {user.is_super_admin ? (
                <Badge color="gold">Суперадмин</Badge>
              ) : null}
            </div>
            <p className="muted">
              Логин и пароль — основной вход; почта и Telegram помогают
              восстанавливать доступ и создавать клубы.
            </p>
            {linkError ? (
              <small className="red" role="alert">
                {linkError}
              </small>
            ) : null}

            {/* Login & Password */}
            <div className="pl-provider">
              <div className="row">
                <div className="pl-icon">
                  <KeyRound
                    size={21}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <b>Логин и пароль</b>
                  <span className="pl-hint">
                    {user.username ? user.username : "Логин не задан"}
                  </span>
                </div>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                {!user.username ? (
                  <button
                    type="button"
                    className="btn secondary"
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
                ) : null}
                {user.providers.password || user.username || user.email ? (
                  <button
                    type="button"
                    className="btn ghost"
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
                ) : null}
              </div>
            </div>

            {/* Email (recovery & verification) */}
            <div className="pl-provider">
              <div className="row">
                <div className="pl-icon">
                  <Mail
                    size={21}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <b>Электронная почта</b>
                  <span className="pl-hint">
                    {user.email
                      ? !user.email_verified
                        ? `${user.email} · Ожидает подтверждения`
                        : `${user.email} · Подтверждена`
                      : "Не указана · для восстановления и клубов"}
                  </span>
                </div>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={providerBusy}
                  onClick={() => {
                    setEmailModalError(null);
                    setLinkEmailValue(user.email || "");
                    setEmailLinkModalOpen(true);
                  }}
                >
                  {user.email ? "Изменить" : "Добавить"}
                </button>
                {canUnlinkEmail ? (
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={providerBusy}
                    onClick={() => setUnlinkProviderTarget("email")}
                  >
                    Отвязать
                  </button>
                ) : null}
              </div>
            </div>

            {user.email && !user.email_verified ? (
              <div className="row wrap">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={resendBusy}
                  onClick={handleResendVerification}
                >
                  <Mail
                    size={17}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  {resendBusy ? "Отправка..." : "Подтвердить почту"}
                </button>
              </div>
            ) : null}

            {/* Telegram */}
            <div className="pl-provider">
              <div className="row">
                <div className="pl-icon">
                  <Send
                    size={21}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <b>Telegram</b>
                  <span className="pl-hint">
                    {user.providers.telegram
                      ? user.telegram_username
                        ? `@${user.telegram_username} · уведомления и восстановление`
                        : "Подключено · уведомления и восстановление"
                      : "Не подключено · уведомления и восстановление"}
                  </span>
                </div>
              </div>
              {user.providers.telegram && isSoleLoginMethod ? (
                <Badge color="gray">Единственный вход</Badge>
              ) : user.providers.telegram ? (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={providerBusy}
                  onClick={() => setUnlinkProviderTarget("telegram")}
                >
                  Отвязать
                </button>
              ) : (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={providerBusy}
                  onClick={openTelegramLinkModal}
                >
                  Привязать
                </button>
              )}
            </div>

            {/* Google */}
            <div className="pl-provider">
              <div className="row">
                <div className="pl-icon">
                  <Globe
                    size={21}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <b>Google</b>
                  <span className="pl-hint">
                    {user.providers.google
                      ? "Подключено"
                      : configLoaded && !canLinkGoogle
                      ? "OAuth не настроен"
                      : "Не подключено"}
                  </span>
                </div>
              </div>
              {user.providers.google && isSoleLoginMethod ? (
                <Badge color="gray">Единственный вход</Badge>
              ) : user.providers.google ? (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={providerBusy}
                  onClick={() => setUnlinkProviderTarget("google")}
                >
                  Отвязать
                </button>
              ) : (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={providerBusy || !canLinkGoogle}
                  onClick={() => {
                    setGoogleModalError(null);
                    setGoogleLinkModalOpen(true);
                  }}
                >
                  Привязать
                </button>
              )}
            </div>
          </section>

          <div className="stack">
            <section className="panel stack">
              <h2>Регион</h2>
              <p className="muted">
                Город по умолчанию для афиши матчей и каталога клубов.
              </p>
              <label className="field">
                Город показа
                <select
                  value={selectedCity}
                  onChange={(e) => {
                    const nextCity = e.target.value;
                    setSelectedCity(nextCity);
                    toast(`Выбран регион: ${nextCity}`);
                  }}
                >
                  {cityOptions.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section className="panel stack">
              <h2>Уведомления</h2>
              <p className="muted">
                Карточки игр клуба будут приходить в личные сообщения Telegram.
              </p>

              {user.providers.telegram && user.bot_started ? (
                <button
                  type="button"
                  className="pl-switch"
                  role="switch"
                  aria-checked={notifyDmGames}
                  disabled={savingNotify}
                  onClick={handleToggleNotify}
                >
                  Сообщения об играх
                  <span />
                </button>
              ) : user.providers.telegram ? (
                <div className="row wrap">
                  {cleanBotUsername ? (
                    <a
                      href={`https://t.me/${cleanBotUsername}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn primary"
                      onClick={(e) => {
                        if (isStandalonePwa() || isTma) {
                          e.preventDefault();
                          openTelegramLink(`https://t.me/${cleanBotUsername}`);
                        }
                      }}
                    >
                      <Send
                        size={17}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      Запустить бота
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={checkingRefresh}
                    onClick={handleRefreshLinkStatus}
                  >
                    <RefreshCw
                      size={17}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                    {checkingRefresh ? "Проверяем..." : "Проверить"}
                  </button>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={openTelegramLinkModal}
                  >
                    <Send
                      size={17}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                    Привязать Telegram
                  </button>
                </div>
              )}
            </section>

            {!isTma ? (
              <div>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setLogoutModalOpen(true)}
                >
                  <LogOut
                    size={17}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  Выйти из аккаунта
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {activeTab === "personal" ? (
        <div id="pl-personal" className="pl-split">
          <form className="panel stack" onSubmit={handleSavePayment}>
            <h2>Для сбора оплат</h2>
            <p className="muted">
              Реквизиты для ваших игр. Участники увидят их только на этапе сбора
              оплат.
            </p>
            <label className="field">
              Номер карты
              <input
                type="text"
                name="card"
                inputMode="numeric"
                autoComplete="off"
                maxLength={23}
                placeholder="0000 0000 0000 0000"
                value={paymentCard}
                onChange={(e) => setPaymentCard(formatCardInput(e.target.value))}
                disabled={savingPayment}
              />
            </label>
            <label className="field">
              Получатель
              <input
                type="text"
                name="receiver"
                maxLength={120}
                autoComplete="off"
                placeholder="Имя и фамилия"
                value={paymentRecipient}
                onChange={(e) => setPaymentRecipient(e.target.value)}
                disabled={savingPayment}
              />
            </label>
            {paymentError ? (
              <small className="red" role="alert">
                {paymentError}
              </small>
            ) : null}
            <div>
              <button
                type="submit"
                className="btn primary"
                disabled={savingPayment}
              >
                <Check
                  size={17}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                {savingPayment ? "Сохранение..." : "Сохранить реквизиты"}
              </button>
            </div>
          </form>

          <form className="panel stack" onSubmit={handleSaveLocation}>
            <h2>Домашнее поле</h2>
            <p className="muted">
              Сможете использовать этот адрес при создании игры.
            </p>
            <label className="field">
              Название поля
              <input
                type="text"
                name="location_title"
                maxLength={120}
                placeholder="Арена Спорт"
                value={locTitle}
                onChange={(e) => setLocTitle(e.target.value)}
                disabled={savingLocation}
              />
            </label>
            <label className="field">
              Адрес
              <input
                type="text"
                name="location_address"
                maxLength={240}
                placeholder="ул. Спортивная, 1"
                value={locAddress}
                onChange={(e) => setLocAddress(e.target.value)}
                disabled={savingLocation}
              />
            </label>
            <div className="grid2">
              <label className="field">
                Широта
                <input
                  type="number"
                  name="location_latitude"
                  step="any"
                  min={-90}
                  max={90}
                  placeholder="48.5079"
                  value={locLat}
                  onChange={(e) => setLocLat(e.target.value)}
                  disabled={savingLocation}
                />
              </label>
              <label className="field">
                Долгота
                <input
                  type="number"
                  name="location_longitude"
                  step="any"
                  min={-180}
                  max={180}
                  placeholder="32.2623"
                  value={locLng}
                  onChange={(e) => setLocLng(e.target.value)}
                  disabled={savingLocation}
                />
              </label>
            </div>
            {locationError ? (
              <small className="red" role="alert">
                {locationError}
              </small>
            ) : null}
            <div className="row wrap">
              <button
                type="submit"
                className="btn secondary"
                disabled={savingLocation}
              >
                <MapPin
                  size={17}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                {savingLocation ? "Сохранение..." : "Сохранить локацию"}
              </button>
              {hasAnyLocField ? (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={savingLocation}
                  onClick={handleClearLocation}
                >
                  Очистить
                </button>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}

      {activeTab === "rating" ? (
        <PlayerRatingTeaser
          user={profile}
          primaryClub={primaryClub}
          primaryClubRoles={primaryClubRoles}
        />
      ) : null}

      {/* Edit Player / Position Modal */}
      <ModalSheet
        open={editModalMode !== null}
        onClose={() => {
          if (!savingEdit) setEditModalMode(null);
        }}
        title={
          editModalMode === "edit" ? "Изменить профиль" : "Игровое амплуа"
        }
      >
        <form id="pl-editor" className="stack" onSubmit={handleSaveProfileModal}>
          {editModalMode === "edit" ? (
            <>
              <div className="stack">
                <ImageUploadField
                  label="Аватар"
                  scope="avatar"
                  currentUrl={editAvatarUrl || null}
                  previewNode={
                    <PlayerAvatar
                      name={editDisplayName || displayName}
                      avatarUrl={editAvatarUrl || null}
                      size={58}
                    />
                  }
                  onUploaded={(url) => setEditAvatarUrl(url)}
                />
                {editAvatarUrl ? (
                  <div>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => setEditAvatarUrl("")}
                      disabled={savingEdit}
                    >
                      <Trash2
                        size={16}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      Удалить фото
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="grid2">
                <label className="field">
                  Имя игрока
                  <input
                    type="text"
                    name="name"
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    maxLength={80}
                    required
                    disabled={savingEdit}
                  />
                </label>
                <label className="field">
                  Город
                  <input
                    type="text"
                    name="city"
                    value={editCity}
                    onChange={(e) => setEditCity(e.target.value)}
                    maxLength={100}
                    placeholder="Киев"
                    disabled={savingEdit}
                  />
                </label>
              </div>
            </>
          ) : null}

          <label className="field">
            Основная позиция
            <select
              name="pos"
              value={editPrimaryPosition}
              onChange={(e) =>
                handleSelectEditPrimary(e.target.value as PositionCode | "")
              }
              disabled={savingEdit}
            >
              <option value="">Выберите позицию</option>
              {ALL_POSITIONS.map((pos) => (
                <option key={pos} value={pos}>
                  {`${pos} · ${POSITION_LABELS[pos]}`}
                </option>
              ))}
            </select>
          </label>

          <div>
            <div className="row between wrap">
              <span>Дополнительные позиции</span>
              <small className="muted">
                {editSecondaryPositions.length}/3
              </small>
            </div>
            <div className="pl-selectors">
              {ALL_POSITIONS.map((pos) => {
                const isPrimary = pos === editPrimaryPosition;
                const isChecked = editSecondaryPositions.includes(pos);
                const limitReached =
                  !isChecked && editSecondaryPositions.length >= 3;
                return (
                  <label key={pos}>
                    <input
                      type="checkbox"
                      name="secondary"
                      value={pos}
                      checked={isChecked}
                      disabled={savingEdit || isPrimary || limitReached}
                      onChange={() => handleToggleEditSecondary(pos)}
                    />
                    <span>{pos}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <label className="field">
            Рабочая нога
            <select
              name="foot"
              value={editPreferredFoot}
              onChange={(e) =>
                setEditPreferredFoot(e.target.value as PreferredFoot | "")
              }
              disabled={savingEdit}
            >
              {FOOT_OPTIONS.map((opt) => (
                <option key={opt.value || "none"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {editModalMode === "edit" ? (
            <label className="field">
              О себе
              <textarea
                name="bio"
                rows={3}
                maxLength={1000}
                value={editBio}
                onChange={(e) => setEditBio(e.target.value)}
                placeholder="Расскажите о своей игре"
                disabled={savingEdit}
              />
            </label>
          ) : null}

          {editError ? (
            <small className="red" role="alert">
              {editError}
            </small>
          ) : null}

          <div className="row wrap">
            <button
              type="submit"
              className="btn primary"
              disabled={savingEdit}
            >
              <Check
                size={17}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              {savingEdit ? "Сохранение..." : "Сохранить"}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setEditModalMode(null)}
              disabled={savingEdit}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Remove Coach Block Confirm Modal */}
      <ModalSheet
        open={removeCoachModalOpen}
        onClose={() => {
          if (!savingCoach) setRemoveCoachModalOpen(false);
        }}
        title="Удалить блок тренера?"
      >
        <div className="stack">
          <p className="muted">
            Специализация, стаж и описание исчезнут из карточки. Роли в клубах
            сохранятся.
          </p>
          <div className="row wrap">
            <button
              type="button"
              className="btn danger"
              disabled={savingCoach}
              onClick={handleRemoveCoach}
            >
              {savingCoach ? "Удаление..." : "Удалить"}
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={savingCoach}
              onClick={() => setRemoveCoachModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Telegram Link Modal */}
      <ModalSheet
        open={tgLinkModalOpen}
        onClose={() => setTgLinkModalOpen(false)}
        title="Привязать Telegram"
      >
        <div className="stack">
          <p className="muted">
            Перейдите по ссылке в Telegram и нажмите <strong>Start</strong> в
            боте, затем нажмите «Я подключил — обновить».
          </p>

          {tgBusy && !tgDeepLink ? (
            <p className="muted">Генерируем ссылку...</p>
          ) : null}

          {tgDeepLink ? (
            <div className="stack">
              <div className="row">
                <input type="text" readOnly value={tgDeepLink} />
                <button
                  type="button"
                  className="btn secondary"
                  onClick={handleCopyDeepLink}
                >
                  {tgCopied ? (
                    <Check
                      size={17}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                  ) : (
                    <Copy
                      size={17}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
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
                  <ExternalLink
                    size={17}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  Открыть в Telegram
                </a>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={checkingRefresh}
                  onClick={handleRefreshLinkStatus}
                >
                  <RefreshCw
                    size={17}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  {checkingRefresh ? "Проверяем..." : "Я подключил — обновить"}
                </button>
              </div>
            </div>
          ) : null}

          {cleanBotUsername && !isTma ? (
            <div className="stack">
              <div className="or">или виджет Telegram</div>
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
              <button
                type="button"
                className="btn secondary"
                onClick={openTelegramLinkModal}
              >
                Повторить
              </button>
            ) : null}
            <button
              type="button"
              className="btn ghost"
              onClick={() => setTgLinkModalOpen(false)}
            >
              Закрыть
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Google Link Modal */}
      <ModalSheet
        open={googleLinkModalOpen}
        onClose={() => {
          if (!googleBusy) setGoogleLinkModalOpen(false);
        }}
        title="Привязать Google"
      >
        <div className="stack">
          <p className="muted">
            Выберите Google-аккаунт для быстрого входа в личный кабинет.
          </p>
          {canLinkGoogle ? (
            <div ref={googleLinkBtnRef} />
          ) : (
            <p className="muted">
              Google OAuth не настроен для этого окружения.
            </p>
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
        open={loginLinkModalOpen}
        onClose={() => {
          if (!loginLinkBusy) setLoginLinkModalOpen(false);
        }}
        title="Задать логин"
      >
        <form className="stack" onSubmit={handleLinkLoginSubmit}>
          <p className="muted">
            Логин задаётся один раз и используется для входа вместе с паролем.
          </p>
          <label className="field">
            Логин
            <input
              type="text"
              value={linkUsernameValue}
              onChange={(e) => setLinkUsernameValue(e.target.value)}
              placeholder="alex_99"
              minLength={3}
              maxLength={32}
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={loginLinkBusy}
            />
            <small>3–32 символа: латиница, цифры, _ . -</small>
          </label>
          {!user.providers.password ? (
            <label className="field">
              Пароль
              <input
                type="password"
                value={linkLoginPasswordValue}
                onChange={(e) => setLinkLoginPasswordValue(e.target.value)}
                placeholder="Минимум 8 символов"
                minLength={8}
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
            <button
              type="submit"
              className="btn primary"
              disabled={loginLinkBusy}
            >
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
        open={emailLinkModalOpen}
        onClose={() => {
          if (!emailBusy) setEmailLinkModalOpen(false);
        }}
        title={user.email ? "Изменить почту" : "Добавить почту"}
      >
        <form className="stack" onSubmit={handleLinkEmailSubmit}>
          <p className="muted">
            Почта используется для восстановления пароля и подтверждения профиля
            при создании клубов.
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
              placeholder="Минимум 8 символов"
              minLength={8}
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
              minLength={8}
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
            <button
              type="submit"
              className="btn primary"
              disabled={changePasswordBusy}
            >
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
        open={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
        title="Выйти из аккаунта?"
      >
        <div className="stack">
          <p className="muted">
            Для возвращения в кабинет потребуется войти снова.
          </p>
          <div className="row wrap">
            <button
              type="button"
              className="btn danger"
              onClick={handleConfirmLogout}
            >
              Выйти
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setLogoutModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  );
}
