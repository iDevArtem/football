import { Search } from "lucide-react";
import { categories } from "./shared";
import { coachCategories, type Section } from "./catalog";
export function TrainingFilters({
  section,
  params,
  apply,
}: {
  section: Section;
  params: URLSearchParams;
  apply: (values: Record<string, string>) => void;
}) {
  const coaches = section === "coaches";
  const category = coaches ? "role" : "category";
  const clear = { [category]: "", verified: "" };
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
          placeholder="Имя, место, услуга"
          defaultValue={params.get("q") || ""}
        />
      </label>
      <label>
        Специализация
        <span className="games-search">
          <select name={category} defaultValue={params.get(category) || ""}>
            <option value="">{coaches ? "Все тренеры" : "Все категории"}</option>
            {Object.entries(categories)
              .filter(([k]) => coaches === coachCategories.includes(k))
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
        Есть свободное время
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
