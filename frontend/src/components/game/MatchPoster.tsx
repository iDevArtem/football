import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { API_BASE, getToken } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { KYIV_TIMEZONE } from "../home/homeUtils";
import { MapPin, Users } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { gameTerms, turnout } from "./lobby";
import { limeModel } from "./lime";

import type { GameStep } from "../../utils/createGame";

export type PosterField = "date" | GameStep;
export function Poster({
  status,
  format,
  date,
  time,
  end,
  title,
  venue,
  address,
  price,
  timing,
  edit,
  selected,
}: {
  status: string;
  format: string;
  date: string;
  time: string;
  end: string;
  title: string;
  venue?: string;
  address?: string;
  price: string;
  timing?: string;
  edit?: (key: PosterField) => void;
  selected?: PosterField;
}) {
  function value(key: PosterField, content: ReactNode) {
    return edit ? (
      <button type="button" aria-pressed={selected === key} onClick={() => edit(key)}>
        {content}
      </button>
    ) : (
      content
    );
  }
  return (
    <div className="match-poster">
      <div className="mp-head">
        <span>{status}</span>
        {value("format", <b>{format}</b>)}
      </div>
      <div className="mp-date">{value("date", date)}</div>
      <div className="mp-time">
        {value(
          "schedule",
          <>
            <strong>{time}</strong>
            <span>
              до {end.includes("следующий") && "(+1)"}
              <br />
              {end.slice(0, 5)}
            </span>
          </>,
        )}
      </div>
      <div className="mp-fee">
        {value(
          "terms",
          <>
            <b>{price}</b>
            <small>{timing}</small>
          </>,
        )}
      </div>
      <h2>{value("organizer", title || "Название игры")}</h2>
      <div className="mp-venue">
        {value(
          "place",
          <>
            <MapPin size={16} />
            <span>
              {venue || (edit ? "+ Площадка" : "Место уточним")}
              <small>{address || (!venue && edit && "Можно выбрать позже")}</small>
            </span>
          </>,
        )}
      </div>
    </div>
  );
}

export function Segments({ game }: { game: GameSummary }) {
  const extra = Math.max(game.reserve_limit ?? 0, game.reserve_count);
  return (
    <span aria-hidden="true" className="mp-segments">
      {Array.from({ length: game.max_players + extra }, (_, i) => (
        <i
          key={i}
          data-line={i === game.max_players}
          data-filled={
            i < game.confirmed_count || (i >= game.max_players && i < game.max_players + game.reserve_count)
          }
        />
      ))}
    </span>
  );
}

function watchTheme(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-yard-theme"] });
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", changed);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", changed);
  };
}

function isDark() {
  return getComputedStyle(document.documentElement).getPropertyValue("--yard-mode").trim() === "dark";
}

// A roster change invalidates the image independently of changes to the registration terms.
// Keep the readable HTML card until the matching image has loaded, including on older servers.
export function SavedPoster({
  game,
  invite,
  children,
  showNotes,
}: {
  game: GameSummary;
  invite?: string | null;
  children: ReactNode;
  showNotes?: boolean;
}) {
  const dark = useSyncExternalStore(watchTheme, isDark);
  const { user } = useAuth();
  const [photo, setPhoto] = useState<{ key: string; url: string }>();
  const snapshot = [game.join_version, game.status, game.confirmed_count, game.reserve_count].join(".");
  const path =
    game.id && game.join_version
      ? "/games/" +
        encodeURIComponent(game.id) +
        "/poster.jpg?" +
        new URLSearchParams({ snapshot, dark: String(dark), ...(invite && { invite }) })
      : "";
  const key = JSON.stringify([path, user?.id, game.club_name, game.club_logo_url, game.city]);
  useEffect(() => {
    setPhoto(undefined);
    if (!path) return;
    const controller = new AbortController();
    const token = getToken();
    let url: string;
    async function load() {
      try {
        const response = await fetch(API_BASE + path, {
          signal: controller.signal,
          cache: "no-store",
          headers: token ? { Authorization: "Bearer " + token } : {},
        });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/jpeg")) return;
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        await image.decode();
        if (!controller.signal.aborted) setPhoto({ key, url });
      } catch {
        /* The HTML card remains usable offline. */
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, key]);
  if (!path || photo?.key !== key) return <>{children}</>;
  const m = limeModel(game, Date.now(), KYIV_TIMEZONE);
  const notes = [game.location?.hint, ...m.notes, game.program].filter(Boolean);
  const alt = [
    m.state,
    game.title,
    game.club_name,
    m.day,
    m.start + "–" + m.end,
    gameTerms(game).format,
    gameTerms(game).cost,
    game.location?.title,
    game.location?.setting,
    game.city,
    game.location?.address,
    ...(showNotes ? [] : notes),
    game.confirmed_count + " из " + game.max_players,
    game.reserve_count && "Резерв " + game.reserve_count,
    turnout(game),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <img className="saved-poster" src={photo.url} alt={alt} />
      {showNotes && notes.length > 0 && (
        <details className="poster-notes">
          <summary>Детали игры</summary>
          {notes.map((note, index) => (
            <p key={index}>{note}</p>
          ))}
        </details>
      )}
    </>
  );
}

export function GamePoster({
  game,
  zone,
  showNotes,
}: {
  game: GameSummary;
  zone?: string;
  showNotes?: boolean;
}) {
  const m = limeModel(game, Date.now(), zone ?? KYIV_TIMEZONE);
  return (
    <SavedPoster game={game} showNotes={showNotes}>
      <Poster
        status={m.state}
        format={gameTerms(game).format}
        date={m.day}
        time={m.start}
        end={m.end + (m.notes.includes("Окончание на следующий день") ? " на следующий день" : "")}
        title={game.title}
        venue={game.location?.title || game.location?.address}
        address={[game.city, game.location?.title && game.location.address].filter(Boolean).join(", ")}
        price={m.cost || "Бесплатно"}
        timing={!game.price_pending && m.cost ? m.timing : ""}
      />
      <div className="mp-total">
        <Users size={19} />
        {game.confirmed_count + game.reserve_count} из{" "}
        {game.max_players + Math.max(game.reserve_limit ?? 0, game.reserve_count)}
        <Segments game={game} />
        {turnout(game)}
      </div>
    </SavedPoster>
  );
}
