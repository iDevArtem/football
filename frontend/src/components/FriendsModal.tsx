import { ErrorState } from "./ui/Feedback";
// frontend/src/components/FriendsModal.tsx
import { useEffect, useState, type FormEvent } from "react";
import { Trash2, UserPlus } from "lucide-react";
import { useTelegram } from "../hooks/useTelegram";
import type { FieldLimits, GameParticipant } from "../types/domain";
import { ModalSheet } from "./ui/ModalSheet";
import { useToast } from "./ui/ToastContext";

export interface FriendsModalProps {
  isOpen: boolean;
  onClose: () => void;
  myFriends: GameParticipant[];
  canAdd: boolean;
  friendCount: string;
  friendLimit?: number;
  limits?: FieldLimits;
  onAddFriend: (name: string) => Promise<void>;
  onRemoveFriend: (participantId: string) => Promise<void>;
}

export function FriendsModal({
  isOpen,
  onClose,
  myFriends,
  canAdd,
  friendCount,
  friendLimit,
  limits,
  onAddFriend,
  onRemoveFriend,
}: FriendsModalProps) {
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const [friendName, setFriendName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setFriendName("");
    }
  }, [isOpen]);

  const hasSpace = friendLimit != null && myFriends.length < friendLimit;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAdd || !hasSpace || !limits || loading) return;
    const trimmed = friendName.trim();
    if (trimmed.length < limits.min_friend_name_length || trimmed.length > limits.max_friend_name_length) {
      setError(`Длина имени друга — от ${limits.min_friend_name_length} до ${limits.max_friend_name_length} символов`);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      await onAddFriend(trimmed);
      setFriendName("");
      hapticNotification("success");
      toast("Друг добавлен в состав");
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось добавить друга");
    } finally {
      setLoading(false);
    }
  };

  const handleRemove = async (id: string) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      await onRemoveFriend(id);
      hapticNotification("success");
      toast("Запись друга отменена");
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось удалить друга");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalSheet
      open={isOpen}
      onClose={() => {
        if (!loading) onClose();
      }}
      title={`Мои друзья · ${friendCount}`}
    >
      <p className="muted">
        Друг займёт место в составе или встанет в резерв вместе с остальными
        участниками.
      </p>

      {error ? (
        <ErrorState>{error}</ErrorState>
      ) : null}

      {myFriends.length > 0 ? (
        <div className="stack">
          {myFriends.map((friend) => (
            <div key={friend.id} className="row between">
              <span>
                <b>{friend.display_name}</b>{" "}
                <small className="muted">
                  ({friend.status === "confirmed" ? "в основе" : "в резерве"})
                </small>
              </span>
              <button
                type="button"
                className="ib"
                aria-label={`Отменить запись друга ${friend.display_name}`}
                title="Отменить запись"
                disabled={loading}
                onClick={() => handleRemove(friend.id)}
              >
                <Trash2
                  size={20}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {!canAdd ? (
        <div className="quiet">Добавление друзей закрыто.</div>
      ) : !limits || friendLimit == null ? (
        <div className="quiet">Лимит друзей недоступен.</div>
      ) : hasSpace ? (
        <form onSubmit={handleSubmit}>
          <label className="field">
            Имя друга
            <input
              type="text"
              name="friend_name"
              value={friendName}
              onChange={(e) => {
                setFriendName(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Например, Олег"
              minLength={limits.min_friend_name_length}
              maxLength={limits.max_friend_name_length}
              required
              autoFocus
            />
          </label>
          <button
            type="submit"
            className="btn primary"
            disabled={loading || friendName.trim().length < limits.min_friend_name_length}
          >
            <UserPlus
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>{loading ? "Добавляем..." : "Добавить друга"}</span>
          </button>
        </form>
      ) : (
        <div className="quiet">Достигнут лимит друзей ({friendLimit}).</div>
      )}

      <button
        type="button"
        className="btn secondary"
        disabled={loading}
        onClick={onClose}
      >
        Готово
      </button>
    </ModalSheet>
  );
}
