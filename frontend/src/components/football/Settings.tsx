import { useState } from "react";
import { LockKeyhole, Settings2 } from "lucide-react";
import { apiRequest } from "../../api/client";
import { levels, sections, type Preferences, type Section } from "../../types/football";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { readScores, ScoreFields } from "./Skills";

interface Props {
  settings: Preferences;
  clubs: { id: string; name: string }[];
  refresh: () => Promise<void>;
}

export function FootballSettings({ settings, clubs, refresh }: Props) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [self, setSelf] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keys = Object.keys(sections) as Section[];
  const publicCount = keys.filter((k) => settings.visibility[k]?.length).length;
  return (
    <>
      <button
        type="button"
        className="fb-action"
        onClick={() => {
          setOpen(true);
          setSelf(!!settings.self_scores);
          setError("");
        }}
      >
        <Settings2 size={18} /> Профиль и доступ
      </button>
      <small>
        <LockKeyhole size={14} />{" "}
        {publicCount ? "Открыто разделов для клубов · " + publicCount : "Все разделы видны только вам"}
      </small>
      {open && (
        <ModalSheet
          open
          title="Футбольный профиль"
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <form
            className="fb"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const form = new FormData(e.currentTarget);
              const values = {
                formats: form.getAll("format").map(Number),
                level: form.get("level") || null,
                age_group: form.get("age") || null,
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
                setOpen(false);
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
                <input type="checkbox" checked={self} onChange={(e) => setSelf(e.target.checked)} />{" "}
                Оценить свои навыки от 1 до 10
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
                <select name="age" defaultValue={settings.age_group ?? ""}>
                  <option value="">Не указана</option>
                  {["<18", "18–24", "25–34", "35–44", "45+"].map((v) => (
                    <option key={v} value={v}>
                      {v === "<18" ? "До 18" : v}
                    </option>
                  ))}
                </select>
              </label>
              <div className="fb-inputs">
                <label>
                  Рост, см
                  <input
                    name="height"
                    type="number"
                    min={50}
                    max={260}
                    defaultValue={settings.height_cm ?? ""}
                  />
                </label>
                <label>
                  Вес, кг
                  <input
                    name="weight"
                    type="number"
                    min={15}
                    max={350}
                    defaultValue={settings.weight_kg ?? ""}
                  />
                </label>
              </div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>Доступ для клубов</legend>
              <small>
                Отметьте, что увидят участники каждого клуба. Учитываются только открытые игры этого
                клуба. Пустой выбор оставляет разделы личными.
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
      )}
    </>
  );
}
