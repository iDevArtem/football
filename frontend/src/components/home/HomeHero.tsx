import { Link } from "react-router-dom";
import { ChevronRight, LogIn } from "lucide-react";
import type { User } from "../../types/domain";
import type { Football } from "../../types/football";
import { PlayerShieldCard } from "../PlayerShieldCard";
import { POSITION_LABELS } from "../ui/Badges";

export function HomeHero({ user, data }: { user: User | null; data?: Football }) {
  if (!user) return (
    <section className="field-guest">
      <div className="gm-kicker">Футбол</div>
      <h1>Моё <em>поле</em></h1>
      <Link to="/login?next=%2F"><LogIn size={17} /> Войти в профиль</Link>
    </section>
  );
  const name = user.display_name || user.first_name || user.username || "Игрок";
  const pos = user.player_profile?.primary_position;
  const stats = data?.stats;
  return (
    <section className="field-player">
      <Link to="/cabinet/profile" className="field-card" aria-label="Открыть мой профиль">
        <PlayerShieldCard name={name.split(" ")[0]} avatarUrl={user.avatar_url} primaryPosition={pos} city={user.city} />
      </Link>
      <div>
        <div className="gm-kicker">Моё поле</div>
        <h1>{name}</h1>
        <p>{[POSITION_LABELS[pos], user.city].filter(Boolean).join(" · ") || "Игрок"}</p>
        <Link className="field-numbers" to="/cabinet/profile?tab=rating" aria-label="Моя статистика">
          <span><b>{stats?.matches ?? "—"}</b>Матчи</span>
          <span><b>{stats?.goals ?? "—"}</b>Голы</span>
          <span><b>{stats?.assists ?? "—"}</b>Ассисты</span>
          <ChevronRight size={16} />
        </Link>
      </div>
    </section>
  );
}
