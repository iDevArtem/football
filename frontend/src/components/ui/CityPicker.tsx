import { useState } from "react";
import { Check, MapPin, Search } from "lucide-react";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";

export function CityPicker({
  city,
  suggested,
  onPick,
}: {
  city: string;
  suggested: (string | undefined | null)[];
  onPick: (city: string) => void;
}) {
  const { availableCities } = useCityFilter();
  const [text, setText] = useState("");
  const search = text.trim().toLowerCase();
  const cities = Array.from(
    new Set([ALL_CITIES, city, ...suggested, ...availableCities].filter(Boolean)),
  ).filter((c) => c.toLowerCase().includes(search));
  const choose = (c: string) => onPick(c === ALL_CITIES ? "" : c);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (search) choose(text.trim());
      }}
    >
      <label className="games-search">
        <Search size={19} />
        <input
          type="search"
          value={text}
          maxLength={64}
          onChange={(e) => setText(e.target.value)}
          placeholder="Введите город"
          aria-label="Введите город"
        />
      </label>
      <div className="games-cities">
        {search && !cities.some((c) => c.toLowerCase() === search) && (
          <button>Найти в городе «{text.trim()}»</button>
        )}
        {cities.map((c) => (
          <button key={c} type="button" onClick={() => choose(c)}>
            <MapPin size={18} />
            {c}
            {(city || ALL_CITIES) === c && <Check size={18} />}
          </button>
        ))}
      </div>
    </form>
  );
}
