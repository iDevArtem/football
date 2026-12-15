// frontend/src/components/Navbar.tsx
import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, Home, LogIn, MapPin, Menu } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import { useTelegram } from "../hooks/useTelegram";
import { BrandLogo } from "./ui/BrandLogo";
import { ModalSheet } from "./ui/ModalSheet";
import { PlayerAvatar } from "./ui/PlayerAvatar";

type NavModalMode = "city" | "nav" | null;

function navLinkClass({ isActive }: { isActive: boolean }): string {
  return isActive ? "navit on" : "navit";
}

export function Navbar() {
  const { user, loading } = useAuth();
  const { isTma } = useTelegram();
  const { selectedCity, setSelectedCity, availableCities } = useCityFilter();
  const navigate = useNavigate();
  const location = useLocation();
  const [activeModal, setActiveModal] = useState<NavModalMode>(null);

  useEffect(() => {
    setActiveModal(null);
  }, [location.pathname]);

  const displayName =
    user?.display_name || user?.first_name || user?.email || "Игрок";
  const firstName =
    displayName.trim().split(/\s+/)[0] || user?.first_name || "Игрок";

  const cityOptions = useMemo(() => {
    const unique = new Set<string>([ALL_CITIES, ...availableCities]);
    if (selectedCity && selectedCity !== ALL_CITIES) {
      unique.add(selectedCity);
    }
    return Array.from(unique);
  }, [availableCities, selectedCity]);

  const goTo = (path: string) => {
    setActiveModal(null);
    navigate(path);
  };

  if (isTma) {
    return (
      <header className="miniheader">
        <b>Футбол 5×5</b>
        <Link to="/" className="ib" aria-label="На главную" title="На главную">
          <Home size={20} strokeWidth={1.85} className="i" aria-hidden="true" />
        </Link>
      </header>
    );
  }

  return (
    <>
      <header className="top">
        <div className="layout">
          <BrandLogo onClick={() => navigate("/")} />

          <nav aria-label="Основная навигация">
            <NavLink to="/" end className={navLinkClass}>
              <span>Афиша</span>
            </NavLink>
            <NavLink to="/clubs" className={navLinkClass}>
              <span>Клубы</span>
            </NavLink>
            {user ? (
              <NavLink to="/cabinet" className={navLinkClass}>
                <span>Кабинет</span>
              </NavLink>
            ) : null}
          </nav>

          <div className="row right">
            <button
              type="button"
              className="row city"
              onClick={() => setActiveModal("city")}
              aria-label={`Выбрать город: ${selectedCity}`}
            >
              <MapPin
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{selectedCity}</span>
              <ChevronDown
                size={15}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            </button>

            {user ? (
              <button
                type="button"
                className="row who"
                aria-label={`Личный кабинет: ${firstName}`}
                onClick={() => navigate("/cabinet")}
              >
                <PlayerAvatar
                  name={displayName}
                  avatarUrl={user.avatar_url}
                  size={34}
                />
                <span>{firstName}</span>
              </button>
            ) : !loading ? (
              <Link to="/login" className="btn primary">
                <LogIn
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Войти</span>
              </Link>
            ) : null}

            <button
              type="button"
              className="ib"
              aria-label="Навигация"
              title="Навигация"
              onClick={() => setActiveModal("nav")}
            >
              <Menu
                size={20}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </header>

      <ModalSheet
        open={activeModal !== null}
        onClose={() => setActiveModal(null)}
        title={activeModal === "city" ? "Город" : "Меню"}
      >
        {activeModal === "city" ? (
          cityOptions.map((city) => (
            <button
              key={city}
              type="button"
              className={`btn ${selectedCity === city ? "active" : "secondary"}`}
              onClick={() => {
                setSelectedCity(city);
                setActiveModal(null);
              }}
            >
              <MapPin
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{city}</span>
            </button>
          ))
        ) : activeModal === "nav" ? (
          <>
            <button
              type="button"
              className={`btn ${location.pathname === "/" ? "active" : "secondary"}`}
              onClick={() => goTo("/")}
            >
              <span>Афиша</span>
            </button>
            <button
              type="button"
              className={`btn ${location.pathname.startsWith("/clubs") ? "active" : "secondary"}`}
              onClick={() => goTo("/clubs")}
            >
              <span>Каталог клубов</span>
            </button>
            {user ? (
              <button
                type="button"
                className={`btn ${location.pathname.startsWith("/cabinet") ? "active" : "secondary"}`}
                onClick={() => goTo("/cabinet")}
              >
                <span>Личный кабинет</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn primary"
                onClick={() => goTo("/login")}
              >
                <LogIn
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Войти</span>
              </button>
            )}
            <button
              type="button"
              className="btn secondary"
              onClick={() => setActiveModal("city")}
            >
              <MapPin
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{selectedCity}</span>
            </button>
          </>
        ) : null}
      </ModalSheet>
    </>
  );
}
