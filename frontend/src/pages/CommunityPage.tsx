import { searchPayload } from "../components/create-call/draft";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ProfileArenaLayout } from "../components/ProfileArenaLayout";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useGameData } from "../hooks/useGameData";
import type { Me, Report } from "../types/community";
import { CallForm } from "../components/create-call/CallForm";
import { FieldList } from "../components/community/FieldList";
import { PlayerDirectory } from "../components/community/PlayerDirectory";
import { communityTab, isDirectory, isFeed, type Tab } from "../components/community/feed";
import { Complaints } from "../components/community/People";
import { base, useActions } from "../components/community/shared";

export default function CommunityPage() {
  const [params, setParams] = useSearchParams();
  const tab = communityTab(params);
  const me = useGameData<Me>(base + "/me", 60000);
  if (tab === "contacts" && params.get("view") === "requests")
    return <Navigate replace to="/cabinet/notifications?topic=people" />;
  if (isFeed(tab)) return <FieldList me={me} />;
  if (isDirectory(tab)) return <PlayerDirectory me={me} tab={tab} />;
  return (
    <CommunitySection
      key={tab}
      tab={tab}
      me={me}
      go={(next) =>
        setParams(next === "calls" ? {} : { tab: next, ...(params.get("city") ? { city: params.get("city") } : {}) }, {
          replace: tab === "new",
          state: tab === "new" && next === "settings"
            ? { fromCommunity: true, createAfterCard: true }
            : next === "new" ? { fromCommunity: true } : null,
        })
      }
    />
  );
}

function CommunitySection({
  tab,
  me,
  go,
}: {
  tab: Tab;
  me: ReturnType<typeof useGameData<Me>>;
  go: (next: Tab) => void;
}) {
  const navigate = useNavigate();
  const { state, search } = useLocation();
  const city = new URLSearchParams(search).get("city")?.trim();
  const feed = useGameData<Report[]>(tab === "safety" ? base + "/reports" : null);
  const { run, busy } = useActions(
    async () => {
      await Promise.all([me.refresh(), feed.refresh()]);
    },
    (action, result) => {
      if (action === "/me/looking-for-game" && result.id) navigate("/?entry=" + result.id, { replace: true });
    },
  );
  const data = me.data;
  if (tab === "new" && data && !data.limited && data.card) {
    if (data.looking_for_game) return <Navigate replace to={"/?entry=" + data.looking_for_game} />;
    return (
      <CallForm
        me={data}
        city={city || data.card.city}
        area={!city || city === data.card.city ? data.card.area : ""}
        close={() => (state?.fromCommunity ? navigate(-1) : go("calls"))}
        run={run}
        publish={(body) => run("/me/looking-for-game", searchPayload(body), "PUT")}
      />
    );
  }
  return (
    <ProfileArenaLayout tab={tab} go={go} limited={data?.limited}>
      {!data ? (
        me.error ? (
          <ErrorState retry={me.refresh}>{me.error}</ErrorState>
        ) : (
          <LoadingState>Открываем сообщество…</LoadingState>
        )
      ) : tab === "safety" ? (
        <>
          {data.limited && <p role="alert">Доступ к сообществу временно ограничен.</p>}
          {feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : feed.loading ? (
            <LoadingState>Загружаем обращения…</LoadingState>
          ) : (
            <fieldset disabled={busy}>
              <Complaints me={data} rows={feed.data ?? []} run={run} />
            </fieldset>
          )}
        </>
      ) : data.limited ? (
        <>
          <p>Доступ к сообществу временно ограничен.</p>
          <button className="fb-action" onClick={() => go("safety")}>
            Открыть обращения
          </button>
        </>
      ) : (
        <section className="fb-panel">
          <h2>Заполните игровую карточку</h2>
          <p>
            Она нужна, чтобы включить поиск или пригласить игрока. Вы сами решаете, показывать ли её в каталоге
            игроков.
          </p>
          <button className="fb-action" onClick={() => go("settings")}>
            Заполнить карточку
          </button>
        </section>
      )}
    </ProfileArenaLayout>
  );
}
