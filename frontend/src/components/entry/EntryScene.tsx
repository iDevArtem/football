import { Presence } from "../ui/Presence";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CircleHelp, Gamepad2 } from "lucide-react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { GameGuide } from "./GameGuide";
import "./entry.css";

export function EntryScene() {
  const { user } = useAuth();
  const { pathname, key } = useLocation();
  const [guide, openGuide] = useState(false);
  const layout = useRef<HTMLDivElement>(null);

  // Mobile browsers may resize only the visual viewport when the keyboard opens.
  useEffect(() => {
    const view = window.visualViewport;
    const area = layout.current;
    if (!view || !area) return;
    function measure() {
      const covered = view.scale === 1 ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
      area.style.setProperty("--entry-keyboard", covered + "px");
      const active = document.activeElement;
      if (covered && active instanceof HTMLInputElement && area.contains(active)) {
        const rect = active.getBoundingClientRect();
        if (rect.bottom > view.height + view.offsetTop - 8 || rect.top < view.offsetTop + 8)
          active.scrollIntoView({ block: "center", behavior: "instant" });
      }
    }
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
    };
  }, []);
  const page = pathname.toLowerCase().split("/")[1];
  const credentials = page === "login" || page === "register";
  return (
    <main className="overhead entry-scene" data-page={page}>
      <div className="entry-park" aria-hidden="true" />
      <GameTopNavigation withoutDock key={key} user={user} />
      <Link className="call-location" to="/">
        <ArrowLeft size={19} aria-hidden="true" />
        На поле
      </Link>
      <button
        type="button"
        className="field-motion entry-help"
        aria-haspopup="dialog"
        onClick={() => openGuide(true)}
      >
        <CircleHelp size={19} aria-hidden="true" />
        Как играть
      </button>
      <div className="entry-layout" ref={layout}>
        <section className="entry-card" key={key}>
          <Outlet />
        </section>
        {credentials && (
          <Link to="/?mode=demo" className="entry-demo">
            <Gamepad2 aria-hidden="true" />
            <span>
              Попробовать демо<small>Без регистрации</small>
            </span>
          </Link>
        )}
      </div>
      <Presence>{guide && <GameGuide onClose={() => openGuide(false)} />}</Presence>
    </main>
  );
}

export function EntryStatus({ children }: { children: ReactNode }) {
  return (
    <main className="overhead entry-scene entry-status">
      <div className="entry-park" aria-hidden="true" />
      <section className="entry-card">{children}</section>
    </main>
  );
}
