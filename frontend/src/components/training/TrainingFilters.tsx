import { Search } from "lucide-react";
import { categories, formats } from "./shared";
import { coachCategories, type Section } from "./catalog";
import type { Dashboard } from "../../types/training";
export function TrainingFilters({
  section,
  params,
  clubs,
  apply,
}: {
  section: Section;
  params: URLSearchParams;
  clubs: Dashboard["clubs"];
  apply: (values: Record<string, string>) => void;
}) {
  const lessons = section === "lessons";
  const coaches = section === "coaches";
  const category = coaches ? "role" : "category";
  const clear = lessons ? { format: "", club: "", day: "" } : { [category]: "", verified: "" };
  return (
    <form
      className="tr-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const values: Record<string, string> = {};
        for (const k of [...Object.keys(clear), "q", "rate", "available"])
          values[k] = String(f.get(k) || "").trim();
        apply(values);
      }}
    >
      <label className="games-search">
        <Search size={18} />
        <input
          type="search"
          name="q"
          aria-label="Поиск"
          placeholder={lessons ? "Название, место, тренер" : "Имя, место, услуга"}
          defaultValue={params.get("q") || ""}
        />
      </label>
      {lessons ? (
        <>
          <label>
            Формат
            <span className="games-search">
              <select name="format" defaultValue={params.get("format") || ""}>
                <option value="">Все форматы</option>
                {Object.entries(formats).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </span>
          </label>
          {!!clubs.length && (
            <label>
              Клуб
              <span className="games-search">
                <select name="club" defaultValue={params.get("club") || ""}>
                  <option value="">Все клубы</option>
                  {clubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          )}
          <label>
            Дата по месту занятия
            <span className="games-search">
              <input type="date" name="day" defaultValue={params.get("day") || ""} />
            </span>
          </label>
        </>
      ) : (
        <>
          <label>
            Специализация
            <span className="games-search">
              <select name={category} defaultValue={params.get(category) || ""}>
                <option value="">{coaches ? "Все тренеры" : "Все категории"}</option>
                {Object.entries(categories)
                  .filter(([k]) => !coaches || coachCategories.includes(k))
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </span>
          </label>
          <label className="games-switch">
            Подтверждённая квалификация
            <input
              name="verified"
              value="1"
              type="checkbox"
              defaultChecked={params.get("verified") === "1"}
            />
          </label>
        </>
      )}
      <label>
        Цена до
        <span className="games-search">
          <input
            name="rate"
            min="0"
            type="number"
            step="0.01"
            placeholder="Без ограничений"
            defaultValue={params.get("rate") || ""}
          />
          ₴
        </span>
      </label>
      <label className="games-switch">
        {lessons ? "Есть места в составе" : "Есть свободное время"}
        <input type="checkbox" name="available" value="1" defaultChecked={params.get("available") === "1"} />
      </label>
      <div className="games-buttons">
        <button
          type="button"
          className="games-secondary"
          onClick={() => apply({ ...clear, q: "", rate: "", available: "" })}
        >
          Сбросить
        </button>
        <button className="games-action">Показать</button>
      </div>
    </form>
  );
}
