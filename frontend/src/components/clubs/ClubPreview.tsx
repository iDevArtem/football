import { PreviewCard } from "../ui/Presence";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Globe, Link2, Lock, MapPin, UsersRound } from "lucide-react";
import { apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import type { ClubDetail } from "../../types/domain";
import { copyToClipboard } from "../../utils/clipboard";
import { CLUB_ROLE_LABELS } from "../ui/Badges";
import { ClubCrest, getClubColor } from "../ui/ClubCrest";
import { useToast } from "../ui/ToastContext";
import { clubPath, entryAction, workspacePath } from "./clubs";

function ClubIdentity({ club }: { club: ClubDetail }) {
  return (
    <div className="club-identity">
      <ClubCrest clubId={club.id} name={club.name} logoUrl={club.logo_url} size={74} />
      <div>
        <h2>{club.name}</h2>
        <p>
          <MapPin size={16} />
          {club.city || "Без города"} <UsersRound size={16} />
          {club.members_count ?? 0}
        </p>
        {!!club.my_roles.length && (
          <strong>{club.my_roles.map((r) => CLUB_ROLE_LABELS[r]).join(" · ")}</strong>
        )}
      </div>
    </div>
  );
}

export function ClubPreview({
  club,
  workspace = false,
  refresh,
}: {
  club: ClubDetail;
  workspace?: boolean;
  refresh?: () => Promise<void>;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { hapticNotification } = useTelegram();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const action = entryAction(club, !!user);
  const path = clubPath(club);
  const field = [club.default_location?.title, club.default_location?.address].filter(Boolean).join(" · ");
  const publicClub = club.visibility === "public";

  async function request(withdraw: boolean) {
    setError("");
    setBusy(true);
    try {
      await apiRequest("/clubs/" + encodeURIComponent(club.id) + "/join-request", {
        method: withdraw ? "DELETE" : "POST",
      });
      hapticNotification("success");
      toast(withdraw ? "Заявка отозвана" : "Заявка отправлена");
      setConfirm(false);
      await refresh?.();
    } catch (err) {
      hapticNotification("error");
      setError(err instanceof Error ? err.message : "Не удалось изменить заявку");
    } finally {
      setBusy(false);
    }
  }
  return (
    <PreviewCard
      className="games-preview club-card"
      style={{ "--club-color": getClubColor(club.id) } as CSSProperties}
    >
      <div className="games-meta">
        {publicClub ? <Globe size={17} /> : <Lock size={17} />}
        {publicClub ? "Публичный клуб" : "Закрытый клуб"}
        {publicClub && (
          <button
            title="Скопировать ссылку"
            aria-label="Скопировать ссылку"
            onClick={async () => {
              const copied = await copyToClipboard(new URL(path, window.location.origin).href);
              toast(
                copied ? "Ссылка на клуб скопирована" : "Не удалось скопировать ссылку",
                copied ? "info" : "error",
              );
            }}
          >
            <Link2 size={19} />
          </button>
        )}
      </div>
      <ClubIdentity club={club} />
      {club.description && <p className="club-description">{club.description}</p>}
      {field && (
        <p>
          <MapPin size={16} />
          {field}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!workspace && (
        <>
          {action === "withdraw" && (
            <p>{confirm ? "Отозвать заявку на вступление?" : "Заявка на рассмотрении"}</p>
          )}
          <div className="games-buttons">
            {user?.is_super_admin && action !== "enter" && (
              <Link className="games-secondary" to={workspacePath(club.id)}>
                Управление
              </Link>
            )}
            {action === "login" && (
              <Link className="games-action" to={"/login?next=" + encodeURIComponent(path)}>
                Войти и продолжить
              </Link>
            )}
            {action === "enter" && (
              <Link className="games-action" to={workspacePath(club.id)}>
                Перейти в клуб <ChevronRight size={19} />
              </Link>
            )}
            {action === "apply" && (
              <button className="games-action" disabled={busy} onClick={() => void request(false)}>
                {busy ? "Отправляем…" : "Подать заявку"}
              </button>
            )}
            {action === "withdraw" &&
              (confirm ? (
                <>
                  <button className="games-secondary" disabled={busy} onClick={() => setConfirm(false)}>
                    Оставить
                  </button>
                  <button className="games-action" disabled={busy} onClick={() => void request(true)}>
                    Отозвать
                  </button>
                </>
              ) : (
                <button className="games-secondary" disabled={busy} onClick={() => setConfirm(true)}>
                  Отозвать заявку
                </button>
              ))}
            {action === "banned" && <p>Доступ ограничен</p>}
            {action === "private" && <p>Вход по приглашению</p>}
            {action === "unavailable" && <p>Клуб недоступен</p>}
          </div>
        </>
      )}
    </PreviewCard>
  );
}
