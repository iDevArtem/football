import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../../api/client";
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
      <small>{city ? "Клич увидит весь город. Нужны игровая карточка, возраст от 18 лет и подтверждённый аккаунт."
        : "Клич увидят только участники клуба."} Запись идёт сразу в игру.</small>
      <label>Текст клича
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

export function RecruitGame({ id, city, disabled }: { id: string; city: boolean; disabled: boolean }) {
  const [value, setValue] = useState(emptyRecruitment);
  const [post, setPost] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function publish() {
    setBusy(true);
    setError("");
    try {
      setPost((await recruit(id, value)).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось опубликовать клич");
    } finally {
      setBusy(false);
    }
  }
  return post ? <Link className="btn primary" to={"/?entry=" + post}>Открыть клич на поле</Link> : (
    <details>
      <summary>Дать клич</summary>
      <fieldset disabled={busy || disabled} className="stack">
        <RecruitmentFields value={value} change={setValue} city={city} />
        {error && <small role="alert">{error} · <Link to="/cabinet/community?tab=settings">Моя карточка</Link></small>}
        <button type="button" className="btn primary" onClick={publish}>
          {busy ? "Публикуем…" : "Опубликовать на поле"}
        </button>
      </fieldset>
    </details>
  );
}
