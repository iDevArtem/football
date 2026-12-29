import { useState } from "react";
import { apiRequest } from "../../api/client";
import { ageGroups, levels, sections, type Preferences, type Section } from "../../types/football";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { readScores, ScoreFields } from "./Skills";

interface Props {
  close: () => void;
  settings: Preferences;
  clubs: { id: string; name: string }[];
  refresh: () => Promise<void>;
}

export function FootballSettings({ settings, clubs, refresh, close }: Props) {
  const { toast } = useToast();
  const [self, setSelf] = useState(!!settings.self_scores);
  const [age, setAge] = useState(settings.age_group ?? "");
  const [visibility, setVisibility] = useState(settings.inline_visibility ?? "hidden");
  const adult = !!age && age !== "<18";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keys = Object.keys(sections) as Section[];
  return (
    <ModalSheet
      className="games-sheet pf-sheet"
      open
      title="Футбольные настройки"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form
        className="fb board-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = new FormData(e.currentTarget);
          const values = {
            formats: form.getAll("format").map(Number),
            level: form.get("level") || null,
            age_group: age || null,
            inline_visibility: adult ? visibility : "hidden",
            height_cm: Number(form.get("height")) || null,
            weight_kg: Number(form.get("weight")) || null,
            self_scores: self ? readScores(form) : null,
            visibility: Object.fromEntries(keys.map((k) => [k, form.getAll(k)])),
          };
          setBusy(true);
          setError("");
          try {
            await apiRequest("/football/me", { method: "PUT", body: JSON.stringify(values) });
            await refresh();
            close();
            toast("Настройки футбольного профиля сохранены");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Не удалось сохранить настройки");
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy}>
          <legend>Любимые форматы</legend>
          <div className="fb-choices">
            {Array.from({ length: 14 }, (_, i) => i + 2).map((n) => (
              <label key={n}>
                <input
                  type="checkbox"
                  name="format"
                  value={n}
                  defaultChecked={settings.formats.includes(n)}
                />
                {n}×{n}
              </label>
            ))}
          </div>
          <label>
            Как вы оцениваете свой уровень
            <select name="level" defaultValue={settings.level ?? ""}>
              <option value="">Не указан</option>
              {Object.entries(levels).map(([key, title]) => (
                <option value={key} key={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label className="fb-check">
            <input type="checkbox" checked={self} onChange={(e) => setSelf(e.target.checked)} /> Оценить свои
            навыки от 1 до 10
          </label>
          {self && <ScoreFields scores={settings.self_scores} />}
          <small>
            Самооценка хранится отдельно от оценок других игроков. Снимите галочку, чтобы удалить её.
          </small>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Личные параметры</legend>
          <small>Заполняются по желанию. Видны только вам.</small>
          <label>
            Возрастная группа
            <select name="age" value={age} onChange={(e) => {
              const next = e.target.value;
              setAge(next);
              if (!next || next === "<18") setVisibility("hidden");
            }}>
              <option value="">Не указана</option>
              {ageGroups.map((v) => (
                <option key={v} value={v}>
                  {v === "<18" ? "До 18" : v}
                </option>
              ))}
            </select>
          </label>
          <div className="fb-inputs">
            <label>
              Рост, см
              <input name="height" type="number" min={50} max={260} defaultValue={settings.height_cm ?? ""} />
            </label>
            <label>
              Вес, кг
              <input name="weight" type="number" min={15} max={350} defaultValue={settings.weight_kg ?? ""} />
            </label>
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Кличи через Telegram</legend>
          <small>
            Когда игрок делится карточкой через inline, её могут увидеть в любом чате.
            По умолчанию в составе и резерве вы указаны как «Игрок».
          </small>
          <label className="fb-check">
            <input type="checkbox" checked={adult && visibility !== "hidden"} disabled={!adult}
              onChange={(e) => setVisibility(e.target.checked ? "name" : "hidden")} />
            Показывать моё имя из профиля
          </label>
          <label className="fb-check">
            <input type="checkbox" checked={adult && visibility === "profile"}
              disabled={!adult || visibility === "hidden"}
              onChange={(e) => setVisibility(e.target.checked ? "profile" : "name")} />
            Добавлять ссылку на мой профиль footbo.link
          </label>
          <small>
            {adult
              ? "По ссылке после входа игроки вне ваших клубов увидят имя и основную позицию."
              : "Чтобы открыть имя, выберите выше возрастную группу от 18 лет."}
          </small>
          <small>В группах, куда бот сам отправил карточку, состав остаётся именным.</small>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Доступ для клубов</legend>
          <small>
            Отметьте, что увидят участники каждого клуба. Учитываются только открытые игры этого клуба. Пустой
            выбор оставляет разделы личными.
          </small>
          {!clubs.length && <p>Сейчас у вас нет активных клубов.</p>}
          {clubs.map((club) => (
            <div key={club.id} className="fb-group">
              <b>{club.name}</b>
              {keys.map((k) => (
                <label key={k} className="fb-check">
                  <input
                    type="checkbox"
                    name={k}
                    value={club.id}
                    defaultChecked={settings.visibility[k]?.includes(club.id) ?? false}
                  />
                  {sections[k]}
                </label>
              ))}
            </div>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <button className="fb-action" disabled={busy}>
          {busy ? "Сохраняем…" : "Сохранить"}
        </button>
      </form>
    </ModalSheet>
  );
}
