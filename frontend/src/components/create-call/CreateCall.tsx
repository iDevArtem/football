import { Presence } from "../ui/Presence";
import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { ArenaDialog } from "../live/ArenaDialog";
import { Link } from "react-router-dom";
import { CallAccess } from "../community/CallAccess";
import type { Run } from "../community/shared";
import { CallSheet } from "./CallSheet";
import { CallArt, Schedule, Target, Terms, type Panel } from "./CallSteps";
import {
  callError,
  callPayload,
  newCall,
  searchExamples,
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
  const { hapticImpact, hapticNotification } = useTelegram();
  const verified = demo || !!user?.is_verified;
  const [draft, setDraft] = useState<Draft>(() => ({ ...newCall(city, area, Date.now(), demo), pitch,
    ...(!demo && { intent: "play", description: searchExamples.play }) }));
  const [step, setStep] = useState<Step>("target");
  const [panel, setPanel] = useState<Panel>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const index = steps.indexOf(step);
  const titles = {
    target: demo ? "Кого ищем?" : "Что ищете?",
    schedule: "Где и когда?",
    terms: "Условия",
  };
  const update: Patch = (changes) => {
    setDraft((prev) => {
      const next = { ...prev, ...changes };
      if (next.game || next.pitch?.city.trim().toLowerCase() !== next.city.trim().toLowerCase())
        next.pitch = undefined;
      return next;
    });
    setError("");
  };
  function back() {
    if (lock.current) return;
    if (panel) return setPanel(undefined);
    if (index === 0) return close();
    setStep(steps[index - 1]);
    setError("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || panel) return;
    const now = Date.now();
    for (const key of steps.slice(0, index + 1)) {
      const message = callError(key, draft, me, now);
      if (message) {
        setStep(key);
        setError(message);
        hapticNotification("error");
        return;
      }
    }
    setError("");
    if (step !== "terms") {
      hapticImpact("light");
      setStep(steps[index + 1]);
      return;
    }
    if (!draft.club && !verified) return;
    lock.current = true;
    setSaving(true);
    try {
      if (await publish({ ...callPayload(draft), ...(!demo && { searching: true }) })) {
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
    <ArenaDialog label={demo ? "Новый клич" : "Ищу игру"} back={back}>
      <div className="arena-stage prep-stage cg-stage cc-stage" data-step={step}>
        <CallArt d={draft} step={step} />
        <nav aria-label="Создание клича">
          <button type="button" aria-label="Назад" disabled={saving} onClick={back}>
            <ChevronLeft />
          </button>
        </nav>
        {!me.wide && !me.clubs.length ? (
          <section className="arena-card prep-card cg-card">
            <h2>Ищу игру</h2>
            <div className="cc-requirements">
              <p>Городские кличи могут давать игроки от 18 лет с подтверждённым аккаунтом.</p>
              <p>До 18 лет и без указания возраста можно давать кличи в своих клубах и откликаться на городские.</p>
              {me.age_missing && !verified && (
                <Link to="/cabinet/profile?tab=account">Подтвердить почту или привязать Telegram</Link>
              )}
              <Link to="/clubs">Найти клуб</Link>
            </div>
            {me.age_missing && run ? (
              <CallAccess reason="age" run={run} className="main-action" />
            ) : (
              <button className="main-action" onClick={close}>К кличам</button>
            )}
          </section>
        ) : (
          <form className="arena-card prep-card cg-card" key={step} noValidate onSubmit={submit}>
            <header aria-live="polite">
              <small>
                {demo ? "Демо · Новый клич" : "Ищу игру"} · {index + 1} из {steps.length}
              </small>
              <h2>{titles[step]}</h2>
            </header>
            <fieldset disabled={saving}>
              {step === "target" && <Target {...props} />}
              {step === "schedule" && <Schedule {...props} />}
              {step === "terms" && <Terms {...props} me={me} verified={verified} run={run} />}
            </fieldset>
            {error && <small role="alert">{error}</small>}
            <button
              className="main-action"
              type="submit"
              disabled={saving || (step === "terms" && me.wide && !draft.club && !verified)}
            >
              {step === "terms" ? (
                saving ? (
                  "Публикуем…"
                ) : demo ? (
                  "Выйти на поле"
                ) : (
                  "Опубликовать"
                )
              ) : (
                <>
                  Далее <ArrowRight />
                </>
              )}
            </button>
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
