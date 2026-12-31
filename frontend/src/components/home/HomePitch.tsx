import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Check, Navigation, MapPin } from "lucide-react";
import { useCityFilter } from "../../hooks/useCityFilter";
import type { GameSummary } from "../../types/domain";
import type { FieldEntry } from "../../types/community";
import { SoccerBallGlyph } from "../ui/SoccerBallGlyph";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { distance, type Point } from "./yardFeed";
import { pluralizeRu } from "../../utils/createGame";
import { prefersReducedMotion } from "./homeUtils";

export function Launch() {
  const [show, set] = useState(() => {
    try {
      return !sessionStorage.getItem("yard.intro") && !prefersReducedMotion();
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!show) return;
    try {
      sessionStorage.setItem("yard.intro", "1");
    } catch {}
    const timer = setTimeout(() => set(false), 1200);
    return () => clearTimeout(timer);
  }, [show]);
  return show ? (
    <button className="hp-launch" aria-label="Продолжить" onClick={() => set(false)}>
      <Ball />
    </button>
  ) : null;
}
export function Brand() {
  return <img className="hp-brand" alt="Footbo.Link" src="/assets/pitch/Footbo-Link.svg" />;
}
function Ball() {
  return (
    <span className="hp-ball" aria-hidden="true">
      <SoccerBallGlyph size={18} />
    </span>
  );
}
export function Faces({ people }: { people: FieldEntry[] }) {
  return (
    <span className="hp-faces">
      {people.map((p) => (
        <PlayerAvatar key={p.id} size={34} name={p.name} />
      ))}
    </span>
  );
}

function Figure({ index }: { index: number }) {
  return (
    <i className="hp-man">
      <img alt="" src={"/assets/pitch/s" + index + ".png"} />
      <img alt="" src={"/assets/pitch/p" + index + ".png"} />
    </i>
  );
}
const warmup = [
  [30, 32],
  [66, 35],
  [18, 64],
  [78, 66],
];
const expanded = [
  [49, 12],
  [76, 19],
  [25, 24],
  [33, 43],
  [69, 44],
  [22, 57],
  [56, 57],
  [74, 66],
  [31, 75],
  [51, 79],
];
export function Pitch({
  full,
  empty,
  paused,
  people,
  available,
  guest,
  children,
}: {
  full: boolean;
  empty: boolean;
  paused: boolean;
  people: FieldEntry[];
  guest?: boolean;
  available: () => void;
  children?: ReactNode;
}) {
  const n = people.length;
  return (
    <div className="hp-pitch" data-paused={paused} data-empty={empty}>
      {children || (
        <>
          <Brand />
          {!empty &&
            (full ? expanded : warmup).map(([x, y], i) => (
              <div key={i} className="hp-run" style={{ left: x + "%", top: y + "%" }}>
                <Figure index={(i % 2) + (i >= (full ? 5 : 2) ? 2 : 0)} />
              </div>
            ))}
          <Ball />
          {!empty && guest && (
            <button className="hp-social" onClick={available}>
              <Navigation size={18} />
              Войти и найти игроков
              <ChevronRight size={19} />
            </button>
          )}
          {!empty && !!n && (
            <button className="hp-social" onClick={available}>
              <Faces people={people.slice(0, 3)} />
              <span>
                {n > 30 ? "30+" : n}{" "}
                {pluralizeRu(Math.min(30, n), "игрок ищет", "игрока ищут", "игроков ищут")} игру
              </span>
              <ChevronRight size={19} />
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function CityChoice({
  city,
  games,
  pick,
  locate,
}: {
  city: string;
  games: GameSummary[];
  pick: (city: string) => void;
  locate: (point: Point) => void;
}) {
  const { availableCities } = useCityFilter();
  const cities = Array.from(new Set([city, ...games.map((g) => g.city), ...availableCities].filter(Boolean)));
  const [status, set] = useState("");
  const [nearest, setNearest] = useState("");
  function detect() {
    if (!navigator.geolocation) return set("Геолокация недоступна. Выберите город вручную.");
    set("Определяем ближайшее поле…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const closest = games
          .filter((g) => g.city && distance(coords, g) != null)
          .sort((a, b) => distance(coords, a) - distance(coords, b))[0];
        if (!closest) return set("У игр нет координат. Выберите город вручную.");
        locate({ latitude: coords.latitude, longitude: coords.longitude });
        setNearest(closest.city);
        set("Ближайшее поле · " + closest.city + ". Подтвердите город.");
      },
      () => set("Не удалось определить место. Выберите город вручную."),
      { timeout: 10000 },
    );
  }
  return (
    <div className="hp-city">
      <p>Выберите город, чтобы увидеть ближайшие игры.</p>
      <button className="fb-secondary" onClick={detect}>
        <Navigation size={18} />
        Определить автоматически
      </button>
      <span role="status">{status}</span>
      {cities
        .sort((a, b) => Number(b === nearest) - Number(a === nearest))
        .map((c) => (
          <button key={c} onClick={() => pick(c)}>
            {c}
            {c === (nearest || city) ? <Check /> : <ChevronRight size={17} />}
          </button>
        ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const name = String(new FormData(e.currentTarget).get("city")).trim();
          if (name) pick(name);
        }}
      >
        <label className="games-search">
          <MapPin size={16} />
          <input name="city" maxLength={64} aria-label="Город" required placeholder="Другой город" />
        </label>
        <button>Выбрать</button>
      </form>
    </div>
  );
}
