import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../../api/client";
import type { GameSummary } from "../../types/domain";
import { levels } from "../../types/football";
import { positions } from "../community/shared";

export const emptyRecruitment = { description: "", area: "", position: "", level: "" };
type Details = typeof emptyRecruitment;

export function recruit(id: string, data: Details) {
  return apiRequest<{ id: string }>("/community/games/" + id + "/recruitment", {
    method: "PUT",
    body: JSON.stringify({ ...data, position: data.position || null, level: data.level || null }),
  });
}

export function RecruitmentFields({ value, change, city }: {
  value: Details; change: (details: Details) => void; city: boolean;
}) {
  return (
    <div className="stack">
      <small>{city ? "Клич выделит игру на поле и попадёт в сводку для игроков, включивших уведомления. Нужны карточка игрока, возраст от 18 лет и подтверждённый аккаунт."
        : "Клич увидят только участники клуба."} Запись идёт сразу в игру.</small>
      <label>Комментарий к игре
        <input value={value.description} maxLength={280} placeholder="Например, нужен вратарь"
          onChange={e => change({ ...value, description: e.target.value })} />
      </label>
      <label>Район
        <input value={value.area} maxLength={64} placeholder="Можно уточнить позже"
          onChange={e => change({ ...value, area: e.target.value })} />
      </label>
      <label>Кого ищем
        <select value={value.position} onChange={e => change({ ...value, position: e.target.value })}>
          <option value="">Любая позиция</option>
          {Object.entries(positions).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label>Уровень
        <select value={value.level} onChange={e => change({ ...value, level: e.target.value })}>
          <option value="">Любой уровень</option>
          {Object.entries(levels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
    </div>
  );
}

export function RecruitGame({ game, disabled, refresh }: {
  game: GameSummary; disabled: boolean; refresh: () => Promise<void>;
}) {
  const [value, setValue] = useState(emptyRecruitment);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const audience = game.my_field_recruitment;
  async function change() {
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      if (audience) {
        await apiRequest("/community/field/" + game.id + "/action/cancel", { method: "POST", body: "{}" });
      } else {
        await recruit(game.id, value);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось изменить клич");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details key={audience || "off"}>
      <summary>{audience ? (audience === "club" ? "Клич в клубе" : "Клич в городе") : "Дать клич"}</summary>
      <fieldset disabled={busy || disabled} className="stack">
        {audience ? (
          <>
            <Link to={"/?entry=" + game.id}>Посмотреть на поле</Link>
            <small>{game.is_public ? "После снятия клича игра останется на поле." : "После снятия клича игра останется в расписании клуба."}</small>
          </>
        ) : <RecruitmentFields value={value} change={setValue} city={game.is_public} />}
        {error && <small role="alert">{error} · <Link to="/cabinet/community?tab=settings">Моя карточка</Link></small>}
        <button type="button" className="btn primary" onClick={change}>
          {busy ? "Сохраняем…" : audience ? "Снять клич" : "Дать клич"}
        </button>
      </fieldset>
    </details>
  );
}
