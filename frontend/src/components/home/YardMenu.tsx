import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { CalendarCheck, List, MapPin, Map, Menu, Plus, Users, SunMoon, UserRound } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { ModalSheet } from "../ui/ModalSheet";
import { destinations, destinationPath } from "./navigation";

export function YardMenu({ city, children, unread }: { city: string; children: ReactNode; unread?: number }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [dark, setDark] = useState(
    () => getComputedStyle(document.documentElement).getPropertyValue("--yard-mode").trim() === "dark",
  );
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const path = (url: string) => (user ? url : "/login?next=" + encodeURIComponent(url));
  const close = () => setOpen(false);
  useEffect(close, [location.key]);
  function scene(key: "city" | "players" | "my" | "all" | "field" | "map") {
    const next = new URLSearchParams(params);
    next.delete("chooseCity");
    if (key === "city") next.set("chooseCity", "1");
    else if (key === "all" || key === "my" || key === "players") {
      next.delete("match");
      next.delete("pitch");
      next.delete("at");
      if (key === "players") next.delete("map");
      if (key === "my") next.set("mine", "1");
      else next.delete("mine");
    } else if (key === "field") next.delete("map");
    else {
      next.delete("match");
      next.delete("pitch");
      next.delete("at");
      next.set("map", "1");
    }
    setParams(next, {
      replace: true,
      state: {
        ...location.state,
        switched: true,
        yardPlayers: key === "players",
        browse: key === "my" || key === "all" ? true : location.state?.browse,
      },
    });
    close();
  }
  function theme() {
    const root = document.documentElement;
    root.dataset.yardTheme =
      getComputedStyle(root).getPropertyValue("--yard-mode").trim() === "dark" ? "light" : "dark";
    setDark(root.dataset.yardTheme === "dark");
    try {
      localStorage.setItem("football.yard.theme", root.dataset.yardTheme);
    } catch {
      /* Private view */
    }
  }
  return (
    <>
      <header className="yard-top">
        <button aria-label="Меню" aria-expanded={open} onClick={() => setOpen(true)}>
          <Menu size={23} />
          {!!unread && <i />}
        </button>
        <Link aria-label={user ? "Мой профиль" : "Войти"} to={path("/cabinet/profile")}>
          {user ? (
            <PlayerAvatar name={user.display_name || user.first_name} avatarUrl={user.avatar_url} size={40} />
          ) : (
            <UserRound />
          )}
        </Link>
      </header>
      <ModalSheet open={open} onClose={close} className="fb-skin yard-menu" title="Footbo.Link">
        <nav>
          <button aria-pressed={!params.has("mine")} onClick={() => scene("all")}>
            <List />
            Все игры
          </button>
          {user && (
            <button aria-pressed={params.has("mine")} onClick={() => scene("my")}>
              <CalendarCheck />
              Мои игры
            </button>
          )}
          {user ? (
            <button onClick={() => scene("players")}>
              <Users />
              Игроки рядом
            </button>
          ) : (
            <Link to={path(destinationPath("players", city))}>
              <Users />
              Игроки рядом
            </Link>
          )}
          <Link to={path("/games/new?city=" + encodeURIComponent(city))}>
            <Plus />
            Создать игру
          </Link>
          <div className="hp-menu-modes">
            <button aria-pressed={!params.has("map")} onClick={() => scene("field")}>
              <List />
              Поле
            </button>
            <button aria-pressed={params.has("map")} onClick={() => scene("map")}>
              <Map />
              Карта
            </button>
          </div>
          <button onClick={() => scene("city")}>
            <MapPin />
            {city}
          </button>
          <button role="switch" aria-checked={dark} onClick={theme}>
            <SunMoon />
            Тёмная тема
            <i className="hp-switch" />
          </button>
          <details>
            <summary>Ещё {unread ? " · " + unread : ""}</summary>
            <div onClick={close}>{children}</div>
            {(
              [
                "venues",
                "clubs",
                "training",
                "coaches",
                "services",
                ...(user ? (["inbox", "schedule", "history"] as const) : (["login", "register"] as const)),
              ] as const
            ).map((id) => (
              <Link key={id} to={destinationPath(id, city)}>
                {destinations[id][1]}
              </Link>
            ))}
          </details>
        </nav>
      </ModalSheet>
    </>
  );
}
