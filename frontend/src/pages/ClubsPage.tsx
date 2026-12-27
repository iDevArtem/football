import { Presence, PreviewCard, PreviewSlot } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ChevronDown, MapPin, Search, Shield, ShieldPlus } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useAppConfig } from "../hooks/useAppConfig";
import { useGameData } from "../hooks/useGameData";
import { useCompactBoard } from "../hooks/useCompactBoard";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { ClubDetail, ClubSummary } from "../types/domain";
import { ClubFrame } from "../components/clubs/ClubFrame";
import { ClubList } from "../components/clubs/ClubList";
import { ClubPreview } from "../components/clubs/ClubPreview";
import { clubPage, clubPath, memberships, workspacePath } from "../components/clubs/clubs";
import { CreateClubModal } from "../components/CreateClubModal";
import { ModalSheet } from "../components/ui/ModalSheet";
import { CityPicker } from "../components/ui/CityPicker";

type Panel = "city" | "search" | "create";
export default function ClubsPage({ mine = false }: { mine?: boolean }) {
  const { user } = useAuth();
  const { limits, loaded } = useAppConfig();
  const { selectedCity, registerCities } = useCityFilter();
  const compact = useCompactBoard();
  const { slug } = useParams();
  const navigate = useNavigate();
  const { state, search } = useLocation();
  const [params, setParams] = useSearchParams();
  const panelRef = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>();
  const { city, q, path, offset, size } = clubPage(
    params,
    limits?.max_clubs_per_page ?? 20,
    selectedCity === ALL_CITIES ? "" : selectedCity,
  );
  const pending = mine && params.get("tab") === "requests";
  const feed = useGameData<ClubDetail[]>(mine ? "/clubs/my" : loaded ? path : null, 60000);
  const direct = useGameData<ClubDetail>(!mine && slug ? "/clubs/" + encodeURIComponent(slug) : null, 60000);
  const clubs = mine ? memberships(feed.data ?? [], pending, q) : (feed.data?.slice(0, size) ?? []);
  const picked = mine && state?.pickedClub;
  const selected = slug
    ? direct.data
    : picked
      ? clubs.find((c) => c.id === picked)
      : !compact
        ? clubs[0]
        : undefined;
  const loading = feed.loading || (!mine && !loaded);
  const filtered = !!q || (!mine && !!city);
  const next = !mine && feed.data?.length > size;
  const requests = mine && feed.data?.some((c) => c.my_status === "pending");
  useEffect(() => {
    if (!mine && feed.data) registerCities(feed.data.map((c) => c.city));
  }, [feed.data, mine, registerCities]);

  function close() {
    setPanel(undefined);
  }
  function create() {
    if (!user) navigate("/login?next=" + encodeURIComponent("/cabinet/clubs"));
    else setPanel("create");
  }
  function change(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [key, value] of Object.entries(values)) {
      if (value || key === "city") next.set(key, value);
      else next.delete(key);
    }
    navigate({ pathname: mine ? "/cabinet/clubs" : "/clubs", search: next.toString() }, { replace: true });
    close();
    panelRef.current?.scrollTo(0, 0);
  }
  function pick(c: ClubSummary) {
    if (mine) setParams(params, { replace: !compact, state: { pickedClub: c.id, clubPreview: compact } });
    else
      navigate(
        { pathname: clubPath(c), search },
        { replace: !!slug, state: { clubPreview: !slug || state?.clubPreview } },
      );
  }
  function closePreview() {
    if (state?.clubPreview) navigate(-1);
    else navigate({ pathname: mine ? "/cabinet/clubs" : "/clubs", search }, { replace: true });
  }
  async function refresh() {
    await Promise.all([feed.refresh(), direct.refresh()]);
    if (mine && pending && picked) closePreview();
  }
  const card = selected ? (
    <ClubPreview key={selected.id + selected.my_status} club={selected} refresh={refresh} />
  ) : slug ? (
    <PreviewCard className="games-preview">
      {direct.loading ? (
        <LoadingState>Загружаем клуб…</LoadingState>
      ) : (
        <>
          <h2>Клуб недоступен</h2>
          <p role="alert">Проверьте ссылку и доступ к клубу.</p>
          <div className="games-buttons">
            <button className="games-secondary" onClick={() => void direct.refresh()}>
              Повторить
            </button>
            <button className="games-action" onClick={closePreview}>
              Каталог
            </button>
          </div>
        </>
      )}
    </PreviewCard>
  ) : null;
  const catalog = "?city=" + encodeURIComponent(city);
  return (
    <ClubFrame
      city={city}
      action={{ label: "Создать клуб", onClick: create }}
      location={
        mine ? (
          <Link className="call-location" to={"/clubs" + catalog}>
            <Search size={18} />
            <span>Найти клуб</span>
          </Link>
        ) : (
          <button
            className="call-location"
            aria-label={"Выбрать город · " + (city || ALL_CITIES)}
            onClick={() => setPanel("city")}
            aria-haspopup="dialog"
          >
            <MapPin size={18} />
            <span>{city || ALL_CITIES}</span>
            <ChevronDown size={16} />
          </button>
        )
      }
    >
      <section className="games-board" aria-label="Клубы">
        <header className="games-heading">
          <h1>Клубы</h1>
          <button
            className="games-adjust"
            data-active={!!q}
            title="Найти клуб"
            aria-label="Найти клуб по названию"
            aria-haspopup="dialog"
            onClick={() => setPanel("search")}
          >
            <Search size={20} />
          </button>
          <button onClick={create}>
            <ShieldPlus size={19} />
            Создать
          </button>
        </header>
        <nav className="games-tabs" aria-label="Разделы клубов">
          <button
            aria-pressed={!mine}
            onClick={() => (mine ? navigate("/clubs" + catalog) : slug && closePreview())}
          >
            Каталог
          </button>
          <button
            aria-pressed={mine && !pending}
            onClick={() => (mine ? change({ tab: "", q: "" }) : navigate("/cabinet/clubs" + catalog))}
          >
            Мои клубы
          </button>
          <button
            aria-pressed={pending}
            onClick={() =>
              mine
                ? change({ tab: "requests", q: "" })
                : navigate("/cabinet/clubs" + catalog + "&tab=requests")
            }
          >
            Заявки{requests && !pending && <i />}
          </button>
        </nav>
        <div className="games-list" ref={panelRef} aria-label="Список клубов" tabIndex={0}>
          {q && (
            <div className="games-tags">
              <button onClick={() => change({ q: "" })}>{q} ×</button>
            </div>
          )}
          {feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : loading ? (
            <LoadingState>Загружаем клубы…</LoadingState>
          ) : clubs.length ? (
            <ClubList clubs={clubs} selected={selected?.id} pick={pick} />
          ) : (
            <div className="games-empty">
              <Shield />
              <b>
                {filtered || offset
                  ? "Клубы не найдены"
                  : pending
                    ? "Нет заявок на рассмотрении"
                    : mine
                      ? "Вы пока не в клубе"
                      : "Пока нет публичных клубов"}
              </b>
              {filtered ? (
                <button
                  className="games-action"
                  onClick={() => change(mine ? { q: "" } : { q: "", city: "" })}
                >
                  Сбросить фильтры
                </button>
              ) : mine ? (
                <Link className="games-action" to={"/clubs" + catalog}>
                  Найти клуб
                </Link>
              ) : (
                !offset && (
                  <button className="games-action" onClick={create}>
                    Создать клуб
                  </button>
                )
              )}
            </div>
          )}
          {!mine && !loading && !feed.error && (!!offset || next) && (
            <div className="games-buttons club-paging">
              {!!offset && (
                <button className="games-secondary" onClick={() => change({ page: String(offset / size) })}>
                  Назад
                </button>
              )}
              {next && (
                <button
                  className="games-secondary"
                  onClick={() => change({ page: String(offset / size + 2) })}
                >
                  Дальше
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      <PreviewSlot>{!compact && card}</PreviewSlot>
      <Presence>{compact && card && !panel && (
        <ModalSheet
          open
          className="games-sheet games-picked"
          ariaLabel="Карточка клуба"
          onClose={closePreview}
        >
          {card}
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "city" && (
        <ModalSheet open className="games-sheet" title="Город" onClose={close}>
          <CityPicker city={city} suggested={[user?.city]} onPick={(city) => change({ city })} />
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "search" && (
        <ModalSheet open className="games-sheet" title="Найти клуб" onClose={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
            }}
          >
            <label className="games-search">
              <Search size={19} />
              <input
                type="search"
                name="q"
                defaultValue={q}
                maxLength={100}
                aria-label="Название или описание"
                placeholder="Название или описание"
              />
            </label>
            <button className="games-action">Найти</button>
          </form>
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "create" && (
        <CreateClubModal
          isOpen
          onClose={close}
          onCreated={(club) => {
            navigate(workspacePath(club.id));
          }}
        />
      )}</Presence>
    </ClubFrame>
  );
}
