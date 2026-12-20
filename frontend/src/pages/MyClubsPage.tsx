// frontend/src/pages/MyClubsPage.tsx
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Globe,
  Lock,
  MapPin,
  Plus,
  Search,
  ShieldPlus,
  Users,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { CreateClubModal } from "../components/CreateClubModal";
import { Badge, RoleBadge } from "../components/ui/Badges";
import { ClubCrest, getClubColor } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { ClubDetail, ClubSummary } from "../types/domain";

function ClubMetaRow({ club }: { club: ClubSummary }) {
  const isPrivate = club.visibility === "private";
  return (
    <div className="cl-meta cl-minor">
      {club.city ? (
        <span>
          <MapPin size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
          {club.city}
        </span>
      ) : null}
      {typeof club.members_count === "number" ? (
        <span>
          <Users size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
          {club.members_count}
        </span>
      ) : null}
      <span>
        {isPrivate ? (
          <Lock size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
        ) : (
          <Globe size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
        )}
        {isPrivate ? "Закрытый" : "Публичный"}
      </span>
    </div>
  );
}

export function MyClubsPage() {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [pendingClub, setPendingClub] = useState<ClubSummary | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  const loadClubs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<ClubSummary[]>("/clubs/my");
      setClubs(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить ваши клубы"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadClubs();
  }, [loadClubs]);

  const handleCreated = async (club: ClubDetail) => {
    setClubs((prev) => [club, ...prev.filter((c) => c.id !== club.id)]);
    navigate(`/cabinet/clubs/${club.id}`);
  };

  const handleWithdrawPending = async () => {
    if (!pendingClub) return;
    setWithdrawing(true);
    setWithdrawError(null);
    try {
      await apiRequest(`/clubs/${encodeURIComponent(pendingClub.id)}/join-request`, {
        method: "DELETE",
      });
      hapticNotification("success");
      setClubs((prev) => prev.filter((c) => c.id !== pendingClub.id));
      setPendingClub(null);
      toast("Заявка отозвана");
    } catch (err: unknown) {
      hapticNotification("error");
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось отозвать заявку";
      setWithdrawError(message);
    } finally {
      setWithdrawing(false);
    }
  };

  const visibleClubs = clubs.filter(
    (c) =>
      c.is_active !== false &&
      (c.my_status === "active" || c.my_status === "pending" || user?.is_super_admin)
  );

  return (
    <section className="cl-stack">
      <div className="cl-top">
        <SectionHeading as="h1">Мои клубы</SectionHeading>
        <div className="cl-actions">
          <Link to="/clubs" className="btn secondary">
            <Search size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>Каталог</span>
          </Link>
          <button
            type="button"
            className="btn primary"
            onClick={() => setShowCreateModal(true)}
          >
            <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>Создать клуб</span>
          </button>
        </div>
      </div>

      {error ? (
        <div className="panel stack" role="alert">
          <p className="red">{error}</p>
        </div>
      ) : null}

      {loading ? (
        <div className="panel quiet">Загружаем список клубов...</div>
      ) : visibleClubs.length === 0 ? (
        <EmptyState
          icon={ShieldPlus}
          title="Пока нет клубов"
          description="Выберите клуб в своём городе или соберите свою команду."
          action={
            <div className="cl-actions">
              <Link to="/clubs" className="btn primary">
                <Search size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                <span>Найти клуб</span>
              </Link>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setShowCreateModal(true)}
              >
                <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                <span>Создать клуб</span>
              </button>
            </div>
          }
        />
      ) : (
        <div className="cl-grid">
          {visibleClubs.map((club) => {
            const isPending = club.my_status === "pending";
            const style = {
              "--cl-color": getClubColor(club.id || club.name),
            } as CSSProperties;

            const cardBody = (
              <>
                <span className="cl-ghost" aria-hidden="true">
                  <ClubCrest
                    clubId={club.id}
                    name={club.name}
                    logoUrl={club.logo_url}
                    size={210}
                  />
                </span>
                <div className="cl-line">
                  <span className="cl-crest">
                    <ClubCrest
                      clubId={club.id}
                      name={club.name}
                      logoUrl={club.logo_url}
                      size={77}
                    />
                  </span>
                  <div className="cl-fill">
                    <h2 className="cl-headline">{club.name}</h2>
                    <ClubMetaRow club={club} />
                  </div>
                </div>
                {isPending ? (
                  <div className="cl-tail">
                    <Badge color="gold">Заявка на рассмотрении</Badge>
                  </div>
                ) : (
                  <div className="cl-roles">
                    {(club.my_roles.length > 0
                      ? club.my_roles
                      : user?.is_super_admin
                        ? ["super"]
                        : []
                    ).map((role) => (
                      <RoleBadge key={role} role={role} />
                    ))}
                  </div>
                )}
              </>
            );

            if (isPending) {
              return (
                <button
                  key={club.id}
                  type="button"
                  className="panel cl-team cl-card-link"
                  style={style}
                  onClick={() => {
                    setWithdrawError(null);
                    setPendingClub(club);
                  }}
                >
                  {cardBody}
                </button>
              );
            }

            return (
              <Link
                key={club.id}
                to={`/cabinet/clubs/${club.id}`}
                className="panel cl-team cl-card-link"
                style={style}
              >
                {cardBody}
              </Link>
            );
          })}
        </div>
      )}

      <CreateClubModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={handleCreated}
      />

      <ModalSheet
        open={Boolean(pendingClub)}
        onClose={() => {
          if (!withdrawing) {
            setPendingClub(null);
            setWithdrawError(null);
          }
        }}
        title={pendingClub?.name}
      >
        {pendingClub ? (
          <div className="cl-stack">
            <ClubMetaRow club={pendingClub} />
            <p className="muted">
              Заявка на рассмотрении. Когда менеджер её одобрит, вы увидите матчи
              и состав команды.
            </p>
            {withdrawError ? (
              <p className="red" role="alert">
                {withdrawError}
              </p>
            ) : null}
            <div className="cl-actions">
              <button
                type="button"
                className="btn primary"
                disabled={withdrawing}
                onClick={() => setPendingClub(null)}
              >
                Понятно
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={withdrawing}
                onClick={handleWithdrawPending}
              >
                {withdrawing ? "Отзываем..." : "Отозвать заявку"}
              </button>
            </div>
          </div>
        ) : null}
      </ModalSheet>
    </section>
  );
}
