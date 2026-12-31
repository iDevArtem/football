import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { X } from "lucide-react";
import { apiRequest } from "../api/client";
import { CreationArt } from "../components/create-game/CreationArt";
import {
  chooseField,
  editConditions,
  repeatConditions,
  slotValues,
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
import { Organizer } from "../components/create-game/GameSteps";
import { EditorBody } from "../components/create-game/EditorBody";
import { beforeStartStatuses } from "../components/game/lobby";
import type { PosterField } from "../components/game/MatchPoster";
import { ArenaDialog } from "../components/live/ArenaDialog";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useProfileDefault } from "../hooks/useProfileDefault";
import { useGameData } from "../hooks/useGameData";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail, FieldLimits, GameSummary, User } from "../types/domain";
import { gameStepError, gameSteps, validateCreateGameForm, type GameStep } from "../utils/createGame";
import "../components/live/live.css";
import "../components/live/arena.css";
import "../components/live/preparation.css";
import "../styles/create-game.css";

// In-memory recovery also covers Back in a Mini App. Never persist addresses or invitations.
const drafts = new Map<string, { draft: Draft; keys: Map<string, string> }>();

export default function CreateGamePage() {
  const { user } = useAuth();
  const { limits, loaded, retry } = useAppConfig();
  const [params] = useSearchParams();
  const editId = params.get("edit");
  const original = useGameData<GameSummary>(editId ? "/games/" + encodeURIComponent(editId) : null);
  const clubId = params.get("club_id")?.trim();
  const state = useLocation().state;
  const city = state?.city || params.get("city")?.trim();
  const rental = state?.rental as Rental | undefined;
  const home = useProfileDefault("default_location", !clubId && !rental && !state?.field);
  const memberships = useGameData<ClubDetail[]>("/clubs/my", 60000);
  const clubs = (memberships.data ?? []).filter(
    (c) =>
      c.my_status === "active" &&
      (user?.is_super_admin || c.my_roles?.some((r) => r === "owner" || r === "manager")),
  );
  const club = clubs.find((c) => c.id === clubId);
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
            <button onClick={exit}>Назад</button>
          </section>
        </div>
      </ArenaDialog>
    );
  }
  if (!user || !loaded || original.loading || home.loading || (clubId && memberships.loading))
    return unavailable();
  if (!limits) return unavailable("Не удалось загрузить настройки игры.", retry);
  if (editId && (!original.data?.can_manage || !beforeStartStatuses.includes(original.data.status)))
    return unavailable(original.error || "Изменить условия этой встречи нельзя.", original.refresh);
  if (!editId && !user.is_super_admin && limits.max_active_games_per_user === 0)
    return unavailable("Создание игр отключено.");
  if (clubId && !club)
    return unavailable(
      memberships.error || "У вас нет права создавать игры этого клуба.",
      memberships.refresh,
    );
  return (
    <CreateGameForm
      key={[user.id, editId, clubId, params.get("kind"), city].join(":")}
      original={original.data}
      startTraining={params.get("kind") === "training"}
      limits={limits}
      user={
        city && city !== user.city
          ? { ...user, city, default_location: null }
          : home.value
            ? { ...user, default_location: home.value }
            : user
      }
      clubs={clubs}
      club={club}
      rental={club ? undefined : rental}
      field={club || rental ? undefined : state?.field}
      exit={exit}
      loadingClubs={memberships.loading}
      retryClubs={memberships.error ? memberships.refresh : undefined}
    />
  );
}

type Props = {
  original?: GameSummary;
  startTraining: boolean;
  user: User;
  clubs: ClubDetail[];
  club?: ClubDetail;
  rental?: Rental;
  field?: FieldChoice;
  limits: FieldLimits;
  exit: () => void;
  loadingClubs: boolean;
  retryClubs?: () => void;
};

function CreateGameForm({
  original,
  startTraining,
  user,
  limits,
  clubs,
  club,
  rental,
  field,
  exit,
  loadingClubs,
  retryClubs,
}: Props) {
  const [editing] = useState(original);
  const history = useGameData<GameSummary[]>("/games/history", 60000);
  const [repeated, setRepeated] = useState<GameSummary>();
  const [section, select] = useState<PosterField>(editing ? "place" : "schedule");
  const key = JSON.stringify([
    user.id,
    editing?.id,
    editing?.join_version,
    club?.id,
    user.city,
    startTraining,
    rental?.bookingId,
    field?.location,
  ]);
  const dirty = useRef(drafts.has(key));
  const [restored, setRestored] = useState(dirty.current);
  const preferenceKey = "football.game.preferences." + user.id;
  const [draft, setDraft] = useState<Draft>(() => {
    if (drafts.has(key)) return drafts.get(key).draft;
    const initial = { ...newDraft(user, limits, club, rental), ...(field && chooseField(field)) };
    if (editing)
      return {
        ...initial,
        ...repeatConditions(editing),
        kind: editing.kind,
        selectedClubId: editing.club_id || "",
        isPublic: editing.is_public,
        ...slotValues(Date.parse(editing.start_at), editing.duration_minutes),
      };
    if (startTraining) return { ...initial, kind: "training", title: "Тренировка" };
    if (club) return initial;
    if (!field && !rental)
      Object.assign(initial, {
        teamFormat: true,
        organizerPlays: true,
        entryFee: null,
        reserveLimit: "3",
        durationMinutes: "120",
        title: "Вечерний футбол",
      });
    try {
      return restorePreferences(initial, limits, JSON.parse(localStorage.getItem(preferenceKey) || "null"));
    } catch {
      return initial;
    }
  });
  const [recruiting, setRecruiting] = useState(false);
  const [details, setDetails] = useState(emptyRecruitment);
  const [linkBooking, setLinkBooking] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const slot = draft.rental;
  const compatible =
    slot?.bookingId &&
    Number.isInteger(slot.revision) &&
    matchesRental(slot, draft.date + "T" + draft.time, Number(draft.durationMinutes));
  const [panel, setPanel] = useState<PickerMode>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const creationKeys = useRef(drafts.get(key)?.keys ?? new Map<string, string>());
  const { hapticNotification } = useTelegram();
  const navigate = useNavigate();
  const fixedCity = !!draft.selectedClubId;
  useEffect(() => {
    if (dirty.current || editing || field || rental || club || startTraining || !history.data) return;
    const last = history.data
      .filter(
        (g) =>
          g.is_owner &&
          !g.club_id &&
          g.city === user.city &&
          g.kind === "match" &&
          g.status !== "cancelled" &&
          Date.parse(g.start_at) < Date.now(),
      )
      .sort((a, b) => Date.parse(b.start_at) - Date.parse(a.start_at))[0];
    if (last) {
      setRepeated(last);
      setDraft((d) => ({ ...d, ...repeatConditions(last) }));
    }
  }, [history.data]);
  useEffect(() => {
    if (!dirty.current) return;
    drafts.set(key, { draft, keys: creationKeys.current });
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, key]);
  const update: Patch = (changes) => {
    dirty.current = true;
    setRestored(false);
    if (
      "time" in changes &&
      ["Вечерний футбол", "Утренний футбол", "Дневной футбол", "Ночной футбол"].includes(draft.title) &&
      !changes.title
    ) {
      const hour = Number(changes.time.slice(0, 2));
      changes.title =
        (hour < 5 || hour >= 23 ? "Ночной" : hour < 12 ? "Утренний" : hour < 17 ? "Дневной" : "Вечерний") +
        " футбол";
    }
    if ("selectedClubId" in changes || "isPublic" in changes) {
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
    else if (!dirty.current || window.confirm("Отменить изменения и закрыть карточку?")) {
      drafts.delete(key);
      exit();
    }
  }
  function fail(message: string, at?: GameStep) {
    if (at) {
      select(at);
      requestAnimationFrame(() => {
        const panel = form.current?.querySelector<HTMLElement>(".ed-choices");
        panel?.querySelectorAll("details").forEach((el) => {
          el.open = true;
        });
        panel?.scrollIntoView({ block: "nearest" });
      });
    }
    setError(message);
    hapticNotification("error");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || panel) return;
    const now = Date.now();
    const result = validateCreateGameForm(draft, limits, now);
    if (result.ok === false)
      return fail(
        result.error,
        gameSteps.find((key) => gameStepError(key, draft, limits, now)),
      );
    if (!editing && draft.selectedClubId && !clubs.some((c) => c.id === draft.selectedClubId))
      return fail("Клуб недоступен. Выберите организатора.", "organizer");
    if (recruiting && !draft.city.trim()) return fail("Для клича укажите город", "place");
    if (recruiting && details.description.trim().length === 1)
      return fail("Добавьте комментарий от двух символов или оставьте его пустым", "organizer");
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      const payload = result.payload;
      if (editing) {
        if (!!editing.flexible_capacity !== !!payload.flexible_capacity)
          throw new Error("Проверьте режим набора в разделе «Формат».");
        await apiRequest("/admin/games/" + editing.id, {
          method: "PATCH",
          body: JSON.stringify(editConditions(editing, payload)),
        });
        drafts.delete(key);
        hapticNotification("success");
        navigate("/cabinet/games/" + editing.id, {
          replace: true,
          state: { createdGameId: editing.id, edited: true },
        });
        return;
      }
      if (!payload.location && !training && !draft.status) payload.status = "gathering";
      const id = (
        await apiRequest<{ id: string }>("/games", {
          method: "POST",
          body: JSON.stringify(creationRequest(payload, creationKeys.current)),
        })
      ).id;
      drafts.delete(key);
      if (!draft.selectedClubId && (!draft.kind || draft.kind === "match")) {
        try {
          localStorage.setItem(preferenceKey, JSON.stringify(gamePreferences(draft)));
        } catch {
          /* Storage may be unavailable in a private webview. */
        }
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
              action: "link",
              revision: slot.revision,
              game: id,
              key: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
            }),
          });
          bookingMessage = (training ? "Тренировка" : "Игра") + " создана и связана с бронью";
        } catch {
          // The match already exists. Never offer to create it again after a failed link.
          bookingMessage =
            (training ? "Тренировка" : "Игра") + " создана. Не удалось подтвердить связь с бронью.";
        }
      }
      let callMessage: string | undefined;
      let callLink = draft.isPublic && draft.city.trim() ? "/?entry=" + id : undefined;
      if (recruiting) {
        try {
          callLink = "/?entry=" + (await recruit(id, details)).id;
        } catch (err) {
          callMessage =
            "Игра создана. Не удалось включить клич. " +
            (err instanceof Error ? err.message : "") +
            " Повторите через «Пригласить игроков».";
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
  const props = { draft, update, limits };
  const training = draft.kind === "training" || draft.kind === "practice";
  const createLabel = editing
    ? "Сохранить изменения"
    : training
      ? "Создать тренировку"
      : draft.venue.trim()
        ? "Создать игру"
        : "Открыть сбор";
  return (
    <ArenaDialog label={createLabel} className="fb-skin ed-screen" back={back}>
      <form ref={form} className="cg-card ed-form" id="create-game-form" noValidate onSubmit={submit}>
        <header>
          <h1>{editing ? "Изменить игру" : training ? "Новая тренировка" : "Новая игра"}</h1>
          <button type="button" aria-label="Закрыть" disabled={saving} onClick={back}>
            <X />
          </button>
        </header>
        <div className="ed-scroll">
          {restored && <small role="status">Черновик восстановлен</small>}
          <fieldset disabled={saving}>
            <EditorBody
              {...props}
              history={history}
              panel={section}
              select={select}
              pick={setPanel}
              editing={!!editing}
              repeated={repeated}
              repeat={(game) => {
                setRepeated(game);
                update(
                  game
                    ? { ...repeatConditions(game), status: undefined }
                    : {
                        venue: "",
                        venueAddress: "",
                        venueHint: "",
                        venueSetting: "",
                        baseDefaultLocation: null,
                        entryFee: null,
                        hourlyRate: "0",
                        paymentTiming: "after",
                        status: undefined,
                      },
                );
                select("schedule");
              }}
            >
              {editing ? (
                <>
                  <label>
                    Название
                    <input value={draft.title} onChange={(e) => update({ title: e.target.value })} />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.isPublic}
                      onChange={(e) => update({ isPublic: e.target.checked })}
                    />
                    Открытая игра
                  </label>
                </>
              ) : (
                <>
                  <Organizer {...props} user={user} clubs={clubs} loading={loadingClubs} />
                  <label>
                    Этап
                    <select
                      value={draft.status || ""}
                      onChange={(e) => update({ status: (e.target.value as Draft["status"]) || undefined })}
                    >
                      <option value="">По наличию площадки</option>
                      <option value="registration_open">Подтверждена</option>
                      <option value="gathering">Сбор игроков</option>
                    </select>
                  </label>
                  {(draft.isPublic || draft.selectedClubId) && (
                    <label className="cg-link">
                      <input
                        type="checkbox"
                        checked={recruiting}
                        onChange={(e) => setRecruiting(e.target.checked)}
                      />
                      {draft.isPublic ? "Дать клич в городе" : "Дать клич в клубе"}
                    </label>
                  )}
                  {recruiting && (
                    <RecruitmentFields city={draft.isPublic} value={details} change={setDetails} />
                  )}
                  {retryClubs && (
                    <button type="button" onClick={retryClubs}>
                      Повторить загрузку клубов
                    </button>
                  )}
                </>
              )}
            </EditorBody>
          </fieldset>
        </div>
        <footer>
          <button type="button" className="ed-access" onClick={() => select("organizer")}>
            {draft.isPublic ? "Открытая" : "По приглашению"} · {draft.selectedClubId ? "Клуб" : "Личная"} ·
            Настройки
          </button>
          {compatible && (
            <label className="cg-link">
              <input
                type="checkbox"
                checked={linkBooking}
                disabled={saving}
                onChange={(e) => setLinkBooking(e.target.checked)}
              />
              Связать с выбранной бронью
            </label>
          )}
          {error && <small role="alert">{error}</small>}
          <button type="submit" className="main-action" disabled={saving}>
            {saving ? "Сохраняем…" : linkBooking && compatible ? "Создать и связать с бронью" : createLabel}
          </button>
        </footer>
      </form>
      <Presence>
        {(panel === "catalog" || panel === "bookings") && (
          <FieldPicker
            mode={panel}
            fixedCity={fixedCity}
            city={draft.city}
            close={() => setPanel(undefined)}
            choose={(field, slot) => {
              update(chooseField(field, slot, true));
              setPanel(undefined);
            }}
          />
        )}
      </Presence>
    </ArenaDialog>
  );
}
