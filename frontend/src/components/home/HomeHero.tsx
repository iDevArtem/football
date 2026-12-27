import { Link } from "react-router-dom";
import { ChevronRight, LogIn } from "lucide-react";
import type { User } from "../../types/domain";
import type { Football } from "../../types/football";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { POSITION_LABELS } from "../ui/Badges";

export function HomeHero({ user, data }: { user: User | null; data?: Football }) {
  if (!user)
    return (
      <section className="field-player">
        <h1>Моё поле</h1>
        <p>Войдите, чтобы увидеть ближайшую игру, свою позицию и последние результаты.</p>
        <Link className="games-secondary" to="/login?next=%2Fmy-field">
          <LogIn size={17} />
          Войти в профиль
        </Link>
      </section>
    );
  const name = user.display_name || user.first_name || user.username || "Игрок";
  const pos = user.player_profile?.primary_position;
  const stats = data?.stats;
  return (
    <section className="field-player">
      <Link to="/cabinet/profile" className="field-card" aria-label="Открыть мой профиль">
        <PlayerAvatar size={54} avatarUrl={user.avatar_url} name={name} />
        <div>
          <h1>{name}</h1>
          <p>{[POSITION_LABELS[pos], user.city].filter(Boolean).join(" · ") || "Игрок"}</p>
        </div>
        <ChevronRight size={18} />
      </Link>
      <Link className="field-numbers" to="/cabinet/profile?tab=rating" aria-label="Моя статистика">
        <span>
          <b>{stats?.matches ?? "—"}</b>Матчи
        </span>
        <span>
          <b>{stats?.goals ?? "—"}</b>Голы
        </span>
        <span>
          <b>{stats?.assists ?? "—"}</b>Ассисты
        </span>
      </Link>
    </section>
  );
}
