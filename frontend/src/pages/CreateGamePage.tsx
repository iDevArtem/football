import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronLeft, Search, X } from "lucide-react";
import { apiRequest } from "../api/client";
import { CreationArt } from "../components/create-game/CreationArt";
import {
  callField,
  callPayload,
  chooseField,
  creationRequest,
  matchesRental,
  newDraft,
  type Draft,
  type FieldChoice,
  type Patch,
  type Rental,
} from "../components/create-game/draft";
import { FieldPicker, type PickerMode } from "../components/create-game/FieldPicker";
import { Format, Organizer, Place, Schedule, Terms } from "../components/create-game/GameSteps";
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
  canCreateFromCall,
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
  organizer: "Начнём с игры",
  place: "Выбор поля",
  schedule: "Когда играем?",
  format: "Формат игры",
  terms: "Условия игры",
};

export default function CreateGamePage() {
  const { user } = useAuth();
  const { limits, loaded, retry } = useAppConfig();
  const [params] = useSearchParams();
  const callId = params.get("call")?.trim();
  const clubId = !callId && params.get("club_id")?.trim();
  const state = useLocation().state;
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
  const venue = useGameData<Summary>(call?.pitch ? "/venues/" + call.pitch.venue : null, 60000);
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
              <LoadingState>Загружаем настройки матча…</LoadingState>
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
  if (!limits) return unavailable("Не удалось загрузить настройки матча.", retry);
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
      key={[user.id, clubId, callId].join(":")}
      limits={rules}
      user={home.value ? { ...user, default_location: home.value } : user}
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
  const [draft, setDraft] = useState<Draft>(() => ({
    ...newDraft(user, limits, club, rental, call),
    ...(field && chooseField(field)),
  }));
  const [step, setStep] = useState<GameStep>("organizer");
  const [panel, setPanel] = useState<PickerMode | "review">();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const creationKeys = useRef(new Map<string, string>());
  const { hapticNotification, hapticImpact } = useTelegram();
  const navigate = useNavigate();
  const index = gameSteps.indexOf(step);
  const fixedCity = !!(draft.selectedClubId || call);
  const update: Patch = (changes) => {
    setDraft((previous) => ({ ...previous, ...changes }));
    setError("");
  };
  function go(next: GameStep) {
    setError("");
    setPanel(undefined);
    setStep(next);
  }
  function back() {
    if (lock.current) return;
    if (panel) setPanel(undefined);
    else if (index) go(gameSteps[index - 1]);
    else exit();
  }
  function fail(message: string, at: GameStep = step) {
    setStep(at);
    setError(message);
    hapticNotification("error");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || panel) return;
    const now = Date.now();
    const message = gameStepError(step, draft, limits, now);
    if (message) return fail(message);
    if (step === "place" && call && !draft.venue.trim()) return fail("Укажите поле для игры из клича");
    if (step !== "terms") {
      hapticImpact("light");
      go(gameSteps[index + 1]);
      return;
    }
    const result = validateCreateGameForm(draft, limits, now);
    if (result.ok === false)
      return fail(
        result.error,
        gameSteps.find((key) => gameStepError(key, draft, limits, now)),
      );
    if (!call && draft.selectedClubId && !clubs.some((c) => c.id === draft.selectedClubId))
      return fail("Клуб недоступен. Выберите организатора.", "organizer");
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
      hapticNotification("success");
      const slot = draft.rental;
      const matches = slot && matchesRental(slot, payload.start_at, payload.duration_minutes);
      navigate("/cabinet/games/" + id, {
        replace: true,
        state: { createdGameId: id, bookingVenue: matches ? slot.venueId : undefined },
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
  return (
    <ArenaDialog label="Новая игра" back={back}>
      <div className="arena-stage prep-stage cg-stage" data-step={step}>
        <CreationArt
          step={step}
          size={Number(draft.playersPerTeam)}
          search={() => setPanel("catalog")}
        />
        <nav aria-label="Создание игры">
          <button aria-label="Назад" disabled={saving} onClick={back}>
            <ChevronLeft />
          </button>
          {step === "place" ? (
            <button aria-label="Найти поле" onClick={() => setPanel("catalog")}>
              <Search />
            </button>
          ) : (
            index > 0 && (
              <button aria-label="Закрыть создание игры" disabled={saving} onClick={exit}>
                <X />
              </button>
            )
          )}
        </nav>
        <form
          className="arena-card prep-card cg-card"
          key={step}
          id="create-game-form"
          noValidate
          onSubmit={submit}
        >
          <header aria-live="polite">
            <small>
              {call ? "Из клича" : "Новая игра"} · {index + 1} из {gameSteps.length}
            </small>
            <h2>{titles[step]}</h2>
          </header>
          <fieldset disabled={saving}>
            {step === "organizer" && (
              <>
                <Organizer {...props} user={user} clubs={clubs} loading={loadingClubs} />
                {retryClubs && (
                  <button type="button" onClick={retryClubs}>
                    Повторить загрузку клубов
                  </button>
                )}
              </>
            )}
            {step === "place" && <Place {...props} pick={setPanel} />}
            {step === "schedule" && <Schedule {...props} />}
            {step === "format" && <Format {...props} />}
            {step === "terms" && <Terms {...props} review={() => setPanel("review")} />}
          </fieldset>
          {error && <small role="alert">{error}</small>}
          <button type="submit" className="main-action" disabled={saving}>
            {step === "terms" ? (
              saving ? (
                "Создаём игру…"
              ) : (
                "Создать игру"
              )
            ) : (
              <>
                {step === "place" && draft.venue ? "Выбрать поле" : "Далее"} <ArrowRight />
              </>
            )}
          </button>
        </form>
      </div>
      <Presence>{panel === "review" && (
        <ModalSheet open title="Перед созданием" onClose={() => setPanel(undefined)}>
          <GameReview
            draft={draft}
            clubName={call?.club || clubs.find((c) => c.id === draft.selectedClubId)?.name}
          />
          {!user.is_super_admin && (
            <small>Лимит активных игр на одного владельца — {limits.max_active_games_per_user}.</small>
          )}
          <button onClick={() => setPanel(undefined)} className="main-action">
            К условиям игры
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
