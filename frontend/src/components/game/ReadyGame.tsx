import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { copyToClipboard } from "../../utils/clipboard";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../ui/ToastContext";
import { ArenaDialog } from "../live/ArenaDialog";
import "../home/yard.css";
import { Squad } from "../home/YardMatch";
import { GamePoster } from "./MatchPoster";
import { gameTerms, gathering, invitationPath } from "./lobby";
import { limeModel } from "./lime";

export function ReadyGame({
  game,
  close,
  manage,
  children,
  edited,
}: {
  game: GameSummary;
  edited?: boolean;
  close: () => void;
  manage: () => void;
  children?: ReactNode;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [copied, setCopied] = useState("");
  const m = limeModel(game, Date.now());
  const text = [
    game.title + " · " + gameTerms(game).format,
    m.day + " · " + m.start + "–" + m.end + (m.notes.includes("Окончание на следующий день") ? " (+1 день)" : ""),
    [game.city, game.location?.title, game.location?.address, !game.location && "Площадку уточним"]
      .filter(Boolean)
      .join(", "),
    gameTerms(game).cost,
    gathering(game) ? "Сбор игроков · встречу подтвердим позже" : "",
    window.location.origin + invitationPath(game),
  ]
    .filter(Boolean)
    .join("\n");
  const copy = async () => {
    if (await copyToClipboard(text)) setCopied(text);
    else toast("Выделите текст приглашения и скопируйте вручную", "error");
  };
  return (
    <ArenaDialog label="Готовая игра" className="fb-skin ed-screen" back={close}>
      <section className="ed-form">
        <header>
          <h1>
            {edited
              ? "Изменения сохранены"
              : gathering(game)
                ? "Сбор открыт"
                : game.kind === "training"
                  ? "Тренировка создана"
                  : "Игра создана"}
          </h1>
          <Link to={"/games/new?edit=" + game.id} replace>
            Изменить
          </Link>
          <button onClick={close} aria-label="Закрыть">
            <X />
          </button>
        </header>
        <div className="ed-scroll">
          <GamePoster game={game} showNotes />
          <div className="ready-info">{children}</div>
          <Squad game={game} uid={user.id} />
          <details className="ready-info">
            <summary>Посмотреть приглашение</summary>
            <p>{text}</p>
          </details>
        </div>
        <footer>
          <button onClick={manage}>Управление игрой и составом</button>
          <button className="fb-primary" onClick={copy}>
            {text === copied ? "Приглашение скопировано" : "Скопировать приглашение"}
          </button>
        </footer>
      </section>
    </ArenaDialog>
  );
}
