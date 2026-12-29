import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { apiRequest } from "../api/client";
import { CreationArt } from "../components/create-game/CreationArt";
import {
  callField,
  callPayload,
  chooseField,
  creationRequest,
  matchesRental,
  gamePreferences,
  restorePreferences,
  newDraft,
  type Draft,
  type FieldChoice,
  type Patch,
  type Rental,
} from "../components/create-game/draft";
import { FieldPicker, type PickerMode } from "../components/create-game/FieldPicker";
import { emptyRecruitment, recruit, RecruitmentFields } from "../components/game/Recruitment";
import { Format, Kind, Organizer, Place, Schedule, Terms, Training } from "../components/create-game/GameSteps";
import { GameReview } from "../components/create-game/MatchPreviewTicket";
import { ArenaDialog } from "../components/live/ArenaDialog";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useProfileDefault } from "../hooks/useProfileDefault";
import { useGameData } from "../hooks/useGameData";
import { useTelegram } from "../hooks/useTelegram";
import type { Summary } from "../types/venues";
import type { Call, Me } from "../types/community";
import type { ClubDetail, FieldLimits, User } from "../types/domain";
import {
  calculateMatchCost,
  formatPreviewDate,
  canCreateFromCall,
  paymentWhen,
  gameStepError,
  gameSteps,
  validateCreateGameForm,
  type GameStep,
} from "../utils/createGame";
import "../components/live/live.css";
import "../components/live/arena.css";
import "../components/live/preparation.css";
import "../styles/create-game.css";

const titles = {
  organizer: "Кто увидит",
  place: "Где",
  schedule: "Когда",
  format: "Игроки",
  terms: "Оплата и друзья",
};

export default function CreateGamePage() {
  const { user } = useAuth();
  const { limits, loaded, retry } = useAppConfig();
  const [params] = useSearchParams();
  const callId = params.get("call")?.trim();
  const clubId = !callId && params.get("club_id")?.trim();
  const state = useLocation().state;
  const city = state?.city || params.get("city")?.trim();
  const rental = state?.rental as Rental | undefined;
  const home = useProfileDefault("default_location", !callId && !clubId && !rental && !state?.field);
  const source = useGameData<Call[]>(
    callId ? "/community/calls?field=true&focus=" + encodeURIComponent(callId) : null,
    30000,
  );
  const memberships = useGameData<ClubDetail[]>(!callId ? "/clubs/my" : null, 60000);
  const clubs = (memberships.data ?? []).filter(
    (c) =>
      c.my_status === "active" &&
      (user?.is_super_admin || c.my_roles?.some((r) => r === "owner" || r === "manager")),
  );
  const club = clubs.find((c) => c.id === clubId);
  const call = source.data?.find((c) => c.id === callId && c.mine);
  const venue = useGameData<Summary>(call?.pitch ? "/venues/" + call.pitch.venue + "?player=1" : null, 60000);
  const account = useGameData<Me>(call?.club_id ? "/community/me" : null, 60000);
  const navigate = useNavigate();
  function exit() {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/games", { replace: true });
  }
  function unavailable(message?: string, again?: () => void) {
    return (
      <ArenaDialog label="Создание игры" back={exit}>
        <div className="arena-stage prep-stage cg-stage">
          <CreationArt step="organizer" />
          <section className="arena-card prep-card cg-card">
            <h2>Новая игра</h2>
            {message ? (
              <ErrorState retry={again}>{message}</ErrorState>
            ) : (
              <LoadingState>Загружаем настройки игры…</LoadingState>
            )}
            {call?.game_id && (
              <Link className="btn primary" to={"/cabinet/games/" + call.game_id}>
                Открыть игру
              </Link>
            )}
            <button onClick={exit}>Назад</button>
          </section>
        </div>
      </ArenaDialog>
    );
  }
  if (!user || !loaded || home.loading || source.loading || venue.loading || account.loading || (clubId && memberships.loading))
    return unavailable();
  if (!limits) return unavailable("Не удалось загрузить настройки игры.", retry);
  if (!user.is_super_admin && limits.max_active_games_per_user === 0)
    return unavailable("Создание игр отключено.");
  if (clubId && !club)
    return unavailable(
      memberships.error || "У вас нет права создавать игры этого клуба.",
      memberships.refresh,
    );
  if (account.error) return unavailable(account.error, account.refresh);
  if (callId && !canCreateFromCall(call, account.data)) {
    if (call?.linked) return unavailable("У клича уже есть игра или тренировка.");
    if (call?.start <= Date.now()) return unavailable("Время начала игры уже прошло.");
    if (call?.club_id) return unavailable("Клубную игру создаёт организатор клуба.", account.refresh);
    return unavailable(source.error || "Клич закрыт или недоступен.", source.refresh);
  }
  if (call) {
    const minutes = Math.floor((call.end - call.start) / 60000);
    if (minutes < limits.min_duration_minutes || minutes > limits.max_duration_minutes)
      return unavailable(
        `Для игры нужен клич длительностью от ${limits.min_duration_minutes} до ${limits.max_duration_minutes} минут.`,
      );
  }
  const rules = call
    ? {
        ...limits,
        max_game_title_length: Math.min(64, limits.max_game_title_length),
        max_location_title_length: Math.min(64, limits.max_location_title_length),
      }
    : limits;
  return (
    <CreateGameForm
      key={[user.id, clubId, callId, params.get("kind"), city].join(":")}
      startTraining={params.get("kind") === "training"}
      limits={rules}
      user={city && city !== user.city
        ? { ...user, city, default_location: null }
        : home.value ? { ...user, default_location: home.value } : user}
      clubs={clubs}
      club={club}
      call={call}
      rental={call || club ? undefined : rental}
      field={call ? callField(call, venue.data) : club || rental ? undefined : state?.field}
      exit={exit}
      loadingClubs={memberships.loading}
      retryClubs={memberships.error ? memberships.refresh : undefined}
    />
  );
}

type Props = {
  startTraining: boolean;
  user: User;
  clubs: ClubDetail[];
  club?: ClubDetail;
  call?: Call;
  rental?: Rental;
  field?: FieldChoice;
  limits: FieldLimits;
  exit: () => void;
  loadingClubs: boolean;
  retryClubs?: () => void;
};

function CreateGameForm({
  startTraining,
  user,
  limits,
  clubs,
  club,
  call,
  rental,
  field,
  exit,
  loadingClubs,
  retryClubs,
}: Props) {
  const preferenceKey = "football.game.preferences." + user.id;
  const [draft, setDraft] = useState<Draft>(() => {
    const initial = { ...newDraft(user, limits, club, rental, call), ...(field && chooseField(field)) };
    if (startTraining) return { ...initial, kind: "training", title: "Тренировка" };
    if (call || club) return initial;
    try {
      return restorePreferences(initial, limits, JSON.parse(localStorage.getItem(preferenceKey) || "null"));
    } catch {
      return initial;
    }
  });
  const [recruiting, setRecruiting] = useState(false);
  const openedForCall = useRef(false);
  const [details, setDetails] = useState(emptyRecruitment);
  const [linkBooking, setLinkBooking] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const slot = draft.rental;
  const compatible = slot?.bookingId && Number.isInteger(slot.revision) &&
    matchesRental(slot, draft.date + "T" + draft.time, Number(draft.durationMinutes));
  const [panel, setPanel] = useState<PickerMode | "review">();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const creationKeys = useRef(new Map<string, string>());
  const { hapticNotification } = useTelegram();
  const navigate = useNavigate();
  const fixedCity = !!(draft.selectedClubId || call);
  const update: Patch = (changes) => {
    if ("selectedClubId" in changes || "isPublic" in changes) {
      openedForCall.current = false;
      setRecruiting(false);
    }
    if ("rental" in changes || "date" in changes || "time" in changes || "durationMinutes" in changes)
      setLinkBooking(false);
    setDraft((previous) => ({ ...previous, ...changes }));
    setError("");
  };
  function back() {
    if (lock.current) return;
    if (panel) setPanel(undefined);
    else exit();
  }
  function fail(message: string, at?: GameStep) {
    if (at) {
      const heading = form.current?.querySelector<HTMLElement>("#game-" + at);
      heading?.parentElement?.querySelectorAll("details").forEach((el) => { el.open = true; });
      heading?.focus();
    }
    setError(message);
    hapticNotification("error");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || panel) return;
    const now = Date.now();
    if (call && !draft.venue.trim()) return fail("Укажите поле для игры из клича", "place");
    const result = validateCreateGameForm(draft, limits, now);
    if (result.ok === false)
      return fail(
        result.error,
        gameSteps.find((key) => gameStepError(key, draft, limits, now)),
      );
    if (!call && draft.selectedClubId && !clubs.some((c) => c.id === draft.selectedClubId))
      return fail("Клуб недоступен. Выберите организатора.", "organizer");
    if (recruiting && !draft.city.trim()) return fail("Для клича укажите город", "place");
    if (recruiting && details.description.trim().length === 1)
      return fail("Добавьте текст клича от двух символов или оставьте его пустым", "organizer");
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      const payload = result.payload;
      const id = call
        ? (
            await apiRequest<{ game: string }>("/community/calls/" + call.id + "/game", {
              method: "POST",
              body: JSON.stringify(callPayload(payload)),
            })
          ).game
        : (await apiRequest<{ id: string }>("/games", {
            method: "POST",
            body: JSON.stringify(creationRequest(payload, creationKeys.current)),
          })).id;
      if (!call && !draft.selectedClubId && (!draft.kind || draft.kind === "match")) {
        try {
          localStorage.setItem(preferenceKey, JSON.stringify(gamePreferences(draft)));
        } catch { /* Storage may be unavailable in a private webview. */ }
      }
      let bookingMessage: string | undefined;
      let bookingLink: string | undefined;
      if (linkBooking && compatible && matchesRental(slot, payload.start_at, payload.duration_minutes)) {
        const path = "/venues/" + encodeURIComponent(slot.venueId);
        bookingLink = path + "?tab=bookings&player=1&booking=" + encodeURIComponent(slot.bookingId);
        try {
          await apiRequest(path + "/bookings/" + encodeURIComponent(slot.bookingId) + "?player=1", {
            method: "POST",
            body: JSON.stringify({
              action: "link", revision: slot.revision, game: id,
              key: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
            }),
          });
          bookingMessage = (training ? "Тренировка" : "Игра") + " создана и связана с бронью";
        } catch {
          // The match already exists. Never offer to create it again after a failed link.
          bookingMessage = (training ? "Тренировка" : "Игра") + " создана. Не удалось подтвердить связь с бронью.";
        }
      }
      let callMessage: string | undefined;
      let callLink: string | undefined;
      if (recruiting && !call) {
        try {
          callLink = "/?call=" + (await recruit(id, details)).id;
        } catch (err) {
          callMessage = "Не удалось подтвердить публикацию клича. " +
            (err instanceof Error ? err.message : "") + " Повторите через «Поделиться».";
        }
      }
      hapticNotification(callMessage ? "error" : "success");
      navigate("/cabinet/games/" + id, {
        replace: true,
        state: { createdGameId: id, bookingMessage, bookingLink, callLink, callMessage },
      });
    } catch (err) {
      lock.current = false;
      setSaving(false);
      const raw = err instanceof Error && err.message !== "[object Object]" ? err.message : "";
      if (["CONTACT_VERIFICATION_REQUIRED", "EMAIL_NOT_VERIFIED"].includes(raw))
        return fail("Для публикации подтвердите email или привяжите Telegram в профиле.", "organizer");
      fail(raw || "Не удалось создать игру. Проверьте параметры и попробуйте снова.");
    }
  }
  const props = { draft, update, limits, call };
  const training = draft.kind === "training";
  const art = training ? "organizer" : draft.teamFormat ? "format" : "schedule";
  const createLabel = training ? "Создать тренировку" : "Создать игру";
  const cost = calculateMatchCost(draft.hourlyRate, draft.durationMinutes, draft.maxPlayers);
  return (
    <ArenaDialog label={createLabel} back={back}>
      <div className="arena-stage prep-stage cg-stage" data-step={art}>
        <CreationArt step={art} size={Number(draft.playersPerTeam)} />
        <nav aria-label={createLabel}>
          <button aria-label="Назад" disabled={saving} onClick={back}><ChevronLeft /></button>
        </nav>
        <form ref={form} className="arena-card prep-card cg-card cg-single" id="create-game-form"
          noValidate onSubmit={submit}>
          <div className="cg-scroll">
            {gameSteps.map((step) => (
              <fieldset key={step} disabled={saving} aria-labelledby={"game-" + step}>
                <div className="cg-step-title">
                  <h3 id={"game-" + step} tabIndex={-1}>{titles[step]}</h3>
                  {step === "place" && <Kind {...props} />}
                </div>
                {step === "organizer" && (
                  <>
                    <Organizer {...props} user={user} clubs={clubs} loading={loadingClubs} />
                    {!call && <>
                      <label className="cg-link">
                        <input type="checkbox" checked={recruiting} onChange={(e) => {
                          if (e.target.checked && !draft.selectedClubId && !draft.isPublic) {
                            update({ isPublic: true });
                            openedForCall.current = true;
                          } else if (!e.target.checked && openedForCall.current) {
                            update({ isPublic: false });
                          }
                          setRecruiting(e.target.checked);
                        }} />
                        {draft.isPublic ? "Дать клич на поле города" : draft.selectedClubId
                          ? "Дать клич в клубе" : "Опубликовать в афише и дать клич"}
                      </label>
                      {recruiting && <RecruitmentFields city={draft.isPublic} value={details} change={setDetails} />}
                    </>}
                    {retryClubs && <button type="button" onClick={retryClubs}>Повторить загрузку клубов</button>}
                  </>
                )}
                {step === "place" && <Place {...props} pick={setPanel} />}
                {step === "schedule" && <Schedule {...props} />}
                {step === "format" && <>
                  <Format {...props} />
                  {training && <Training {...props} />}
                </>}
                {step === "terms" && <details>
                  <summary>{cost.totalRent ? cost.totalRent + " ₴ · " + paymentWhen(draft.kind, draft.paymentTiming) : "Бесплатно · изменить"}</summary>
                  <div className="cg-block"><Terms {...props} review={() => setPanel("review")} /></div>
                </details>}
              </fieldset>
            ))}
          </div>
          <footer>
            <button className="cg-summary" type="button" disabled={saving} onClick={() => setPanel("review")}>
              {formatPreviewDate(draft.date)} · {draft.time} · {draft.durationMinutes} мин · {cost.totalRent ? cost.totalRent.toLocaleString("ru-RU") + " ₴" : "Бесплатно"}
            </button>
            {compatible && <label className="cg-link">
              <input type="checkbox" checked={linkBooking} disabled={saving}
                onChange={(e) => setLinkBooking(e.target.checked)} />
              Связать с выбранной бронью
            </label>}
            {error && <small role="alert">{error}</small>}
            <button type="submit" className="main-action" disabled={saving}>
              {saving ? "Создаём…" : linkBooking && compatible ? "Создать и связать с бронью" : recruiting ? createLabel + " и дать клич" : createLabel}
            </button>
          </footer>
        </form>
      </div>
      <Presence>{panel === "review" && (
        <ModalSheet open title="Перед созданием" onClose={() => setPanel(undefined)}>
          <GameReview
            draft={draft}
            clubName={call?.club || clubs.find((c) => c.id === draft.selectedClubId)?.name}
          />
          {recruiting && <p>{draft.isPublic ? "Клич на поле города" : "Клич в клубе"} · {details.description || "Нужны игроки"}</p>}
          {!user.is_super_admin && (
            <small>Лимит активных игр на одного владельца — {limits.max_active_games_per_user}.</small>
          )}
          <button onClick={() => setPanel(undefined)} className="main-action">
            К условиям
          </button>
        </ModalSheet>
      )}</Presence>
      <Presence>{(panel === "catalog" || panel === "bookings") && (
        <FieldPicker
          mode={panel}
          fixedCity={fixedCity}
          city={draft.city}
          close={() => setPanel(undefined)}
          choose={(field, slot) => {
            update(chooseField(field, slot));
            setPanel(undefined);
          }}
        />
      )}</Presence>
    </ArenaDialog>
  );
}
