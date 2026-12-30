import { Presence } from "../ui/Presence";
import { useRef, useState, type FormEvent } from "react";
import { ChevronLeft } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { ArenaDialog } from "../live/ArenaDialog";
import { Link } from "react-router-dom";
import { CallAccess } from "../community/CallAccess";
import type { Run } from "../community/shared";
import { CallSheet } from "./CallSheet";
import { AudiencePicker, CallArt, Schedule, Target, Terms, type Panel } from "./CallSteps";
import {
  callError,
  callPayload,
  newCall,
  type Audience,
  type CallPayload,
  type Draft,
  type Patch,
  type Step,
} from "./draft";
import "../live/live.css";
import "../live/arena.css";
import "../live/preparation.css";
import "../../styles/create-game.css";
import "./call.css";

const steps: Step[] = ["target", "schedule", "terms"];
export interface CallFormProps {
  pitch?: Draft["pitch"];
  me: Audience;
  city: string;
  area: string;
  demo?: boolean;
  close: () => void;
  run?: Run;
  publish: (body: CallPayload) => Promise<boolean> | boolean;
}

export default function CreateCall({ me, city, area, pitch, demo = false, close, run, publish }: CallFormProps) {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const verified = demo || !!user?.is_verified;
  const [draft, setDraft] = useState<Draft>(() => ({ ...newCall(city, area, Date.now(), demo), pitch }));
  const extra = useRef<HTMLDetailsElement>(null);
  const [panel, setPanel] = useState<Panel>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const update: Patch = (changes) => {
    setDraft((prev) => {
      const next = { ...prev, ...changes };
      if (next.pitch?.city.trim().toLowerCase() !== next.city.trim().toLowerCase())
        next.pitch = undefined;
      return next;
    });
    setError("");
  };
  function back() {
    if (lock.current) return;
    if (panel) return setPanel(undefined);
    close();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || panel) return;
    const now = Date.now();
    for (const key of steps) {
      const message = callError(key, draft, me, now);
      if (message) {
        if (extra.current && key !== "schedule") extra.current.open = true;
        setError(message);
        hapticNotification("error");
        return;
      }
    }
    setError("");
    if (!draft.club && !verified) return;
    lock.current = true;
    setSaving(true);
    try {
      if (await publish(callPayload(draft))) {
        hapticNotification("success");
        return;
      }
      hapticNotification("error");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const props = { d: draft, update, open: setPanel, demo };
  return (
    <ArenaDialog label="Ищу игру" back={back}>
      <div className="arena-stage prep-stage cg-stage cc-stage" data-step="target">
        <CallArt d={draft} />
        <nav aria-label="Поиск игры">
          <button type="button" aria-label="Назад" disabled={saving} onClick={back}>
            <ChevronLeft />
          </button>
        </nav>
        {!me.wide && !me.clubs.length ? (
          <section className="arena-card prep-card cg-card">
            <h2>Ищу игру</h2>
            <div className="cc-requirements">
              <p>Поиск по городу доступен с 18 лет с подтверждённым аккаунтом.</p>
              <p>До 18 лет и без указания возраста можно искать игру в своём клубе.</p>
              {me.age_missing && !verified && (
                <Link to="/cabinet/profile?tab=account">Подтвердить почту или привязать Telegram</Link>
              )}
              <Link to="/clubs">Найти клуб</Link>
            </div>
            {me.age_missing && run ? (
              <CallAccess reason="age" run={run} className="main-action" />
            ) : (
              <button className="main-action" onClick={close}>Закрыть</button>
            )}
          </section>
        ) : (
          <form className="arena-card prep-card cg-card cg-single" noValidate onSubmit={submit}>
            <div className="cg-scroll">
              <fieldset disabled={saving}>
                <h2>Ищу игру</h2>
                <small>{demo ? "Демо · Поиск виден только здесь." : "Вы появитесь на поле. Организаторы смогут пригласить вас в игру."}</small>
                <Schedule {...props} />
              </fieldset>
              <fieldset disabled={saving}>
                <h3>Кто меня увидит</h3>
                <AudiencePicker {...props} me={me} verified={verified} run={run} />
                <details ref={extra}>
                  <summary>Условия · {draft.places} чел. · {Number(draft.price) ? draft.price + " ₴" : "Бесплатно"}</summary>
                  <div className="cc-extra">
                    <Target {...props} />
                    <Terms {...props} />
                  </div>
                </details>
              </fieldset>
            </div>
            <footer>
              {error && <small role="alert">{error}</small>}
              <button className="main-action" type="submit" disabled={saving || (me.wide && !draft.club && !verified)}>
                {saving ? "Включаем поиск…" : !demo && !draft.club && me.wide ? "Включить для города" : "Включить статус"}
              </button>
            </footer>
          </form>
        )}
      </div>
      <Presence>{panel && (
        <CallSheet
          d={draft}
          update={update}
          demo={demo}
          panel={panel}
          me={me}
          close={() => setPanel(undefined)}
        />
      )}</Presence>
    </ArenaDialog>
  );
}
