import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AlertCircle, Link2, Lock, Send, Settings, UserPlus } from "lucide-react";
import { ClubBoard } from "../components/clubs/ClubBoard";
import { ClubFrame } from "../components/clubs/ClubFrame";
import { ClubMembers } from "../components/clubs/ClubMembers";
import { ClubRequests } from "../components/clubs/ClubRequests";
import { ClubInvites } from "../components/clubs/ClubInvites";
import { ClubChats } from "../components/clubs/ClubChats";
import { ClubSettings } from "../components/clubs/ClubSettings";
import { clubAccess, clubPath, workspaceTab } from "../components/clubs/clubs";
import { useClubData } from "../components/clubs/useClubData";
import type { SettingsDraft } from "../components/clubs/settings";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useAuth } from "../hooks/useAuth";
import type { ClubDetail, ClubMember } from "../types/domain";

const ClubCalendar = lazy(() => import("../components/community/ClubCalendar"));
const ClubCash = lazy(() => import("../components/finance/ClubCash"));

const sections = [
  ["requests", "Заявки", UserPlus],
  ["invites", "Приглашения", Link2],
  ["chats", "Telegram", Send],
  ["settings", "Настройки", Settings],
] as const;
type ManageSection = typeof sections[number][0];

export default function ClubWorkspacePage() {
  const { clubId } = useParams<{ clubId: string }>();
  return <Workspace key={clubId} clubId={clubId} />;
}

function Workspace({ clubId }: { clubId: string }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [section, choose] = useState<ManageSection>("requests");
  const [search, setSearch] = useState("");
  const [changes, setChanges] = useState<SettingsDraft | null>(null);
  const detail = useClubData<ClubDetail>(clubId ? "/clubs/" + encodeURIComponent(clubId) : null);
  const club = detail.data;
  const access = club && clubAccess(club, Boolean(user?.is_super_admin));
  const activeTab = workspaceTab(params.get("tab"), !!access?.manage);
  const requests = useClubData<ClubMember[]>(
    access?.manage ? "/clubs/" + encodeURIComponent(club.id) + "/requests" : null,
    activeTab === "manage",
  );
  const count = requests.data?.length ?? 0;

  useEffect(() => {
    if (!access?.owner) {
      setChanges(null);
      if (section === "settings") choose("requests");
    }
  }, [section, access?.owner]);

  if (!club || !access.available) {
    return (
      <ClubFrame>
        <section className="club-ticket">
          {detail.loading && !club ? (
            <LoadingState>Загружаем клуб…</LoadingState>
          ) : (
            <>
              {detail.error ? <AlertCircle size={42} /> : <Lock size={42} />}
              <h1>Клуб недоступен</h1>
              <p role="alert">
                {club?.my_status === "pending"
                  ? "Ваша заявка ещё на рассмотрении."
                  : "Проверьте ссылку и статус членства в клубе."}
              </p>
              {detail.error && (
                <button className="games-secondary" onClick={() => void detail.refresh()}>
                  Повторить
                </button>
              )}
              <Link to="/cabinet/clubs" className="games-action">Мои клубы</Link>
              {club?.visibility === "public" && <Link to={clubPath(club)}>Страница клуба</Link>}
            </>
          )}
        </section>
      </ClubFrame>
    );
  }

  function onDecision(id: string) {
    requests.setData(current => current?.filter(row => row.id !== id));
    void detail.refresh();
  }

  return (
    <ClubBoard
      club={club}
      requests={count}
      manage={access.manage}
      tab={activeTab}
      change={(tab) => setParams(tab === "games" ? {} : { tab }, { replace: true })}
    >
      {activeTab === "members" && (
        <ClubMembers club={club} isOwner={access.owner} canManageClub={access.manage}
          loadClub={detail.refresh} memberSearch={search} setMemberSearch={setSearch} />
      )}
      {activeTab === "manage" && access.manage && (
        <div className="cl-aside">
          <nav className="cl-menu" aria-label="Управление клубом">
            {sections.map(([key, label, Icon]) => (
              key !== "settings" || access.owner ? (
                <button key={key} type="button" className={section === key ? "btn active" : "btn ghost"}
                  aria-pressed={section === key} onClick={() => choose(key)}>
                  <Icon size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                  <span>{key === "requests" && count ? label + " · " + count : label}</span>
                </button>
              ) : null
            ))}
          </nav>
          <div className="cl-service cl-stack">
            {section === "requests" && (
              requests.loading ? <LoadingState>Загружаем заявки…</LoadingState> :
              requests.error ? <ErrorState retry={requests.refresh}>{requests.error}</ErrorState> :
              user.is_super_admin ? <ClubRequests clubId={club.id} requests={requests.data ?? []}
                remove={onDecision} showInvites={() => choose("invites")} /> :
              <Link className="btn primary" to={"/cabinet/notifications?tab=requests&topic=clubs&club=" + encodeURIComponent(club.id)}>
                Заявки на вступление · {count}
              </Link>
            )}
            {section === "invites" && <ClubInvites clubId={club.id} isOwner={access.owner} />}
            {section === "chats" && <ClubChats clubId={club.id} />}
            {section === "settings" && access.owner && (
              <ClubSettings club={club} changes={changes} setChanges={setChanges} saved={detail.replace} />
            )}
          </div>
        </div>
      )}
      {activeTab === "calendar" && (
        <Suspense fallback={<LoadingState>Загружаем календарь…</LoadingState>}>
          <ClubCalendar key={club.id} club={club.id} />
        </Suspense>
      )}

      {activeTab === "economy" && (
        <Suspense fallback={<LoadingState>Загружаем кассу…</LoadingState>}>
          <ClubCash key={club.id} club={club.id} />
        </Suspense>
      )}
    </ClubBoard>
  );
}
