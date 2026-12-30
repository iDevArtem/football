import { useState } from "react";
import { ArrowLeft, ArrowRight, Gamepad2, MapPin } from "lucide-react";
import { Link } from "react-router-dom";
import { ModalSheet } from "../ui/ModalSheet";
import { useCityFilter } from "../../hooks/useCityFilter";
import "./guide.css";

const steps = [
  {
    tag: "Поле",
    title: "Кто на футбол?",
    text: "Нажмите «+», чтобы создать игру или включить статус «Ищу игру». На поле выберите игру для записи или свободного игрока, чтобы пригласить его.",
  },
  {
    tag: "Список",
    title: "От сбора до свистка",
    text: "В «Списке» выберите дату и игру. Жёлтым отмечены игры, где нужны игроки, красным — те, что уже идут. Когда начнётся ваша игра, вместо «+» появится кнопка LIVE.",
  },
  {
    tag: "Карта",
    title: "Где играем?",
    text: "На метке площадки собраны игры и игроки, которые хотят сыграть здесь. Откройте расписание, чтобы выбрать игру или забронировать поле.",
  },
];

export function GameGuide({
  onClose,
  city,
  chooseCity,
}: {
  onClose: () => void;
  city?: string;
  chooseCity?: (name: string) => void;
}) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(city ?? "");
  const { availableCities } = useCityFilter();
  const info = steps[step];
  const last = step === steps.length - 1;
  const choosing = last && !!chooseCity;
  function next() {
    if (!last) return setStep(step + 1);
    if (chooseCity && name.trim() && name.trim() !== city) chooseCity(name.trim());
    onClose();
  }

  return (
    <ModalSheet open className="game-guide" ariaLabel="Как играть" onClose={onClose}>
      <div key={step} className="guide-picture" data-step={step} aria-hidden="true">
        <span>{info.tag}</span>
        {last && <MapPin size={40} fill="currentColor" />}
      </div>
      <div className="guide-panel">
        <div className="guide-progress" aria-hidden="true">
          {steps.map((s, index) => (
            <i key={s.tag} data-active={index <= step} />
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <span className="guide-count">
            Шаг {step + 1} из {steps.length}
          </span>
          <h2>{info.title}</h2>
          <p>{info.text}</p>
        </div>
        {choosing && (
          <label className="guide-city">
            Город на поле
            <input
              value={name}
              list="guide-cities"
              maxLength={64}
              autoComplete="address-level2"
              enterKeyHint="done"
              placeholder="Введите город"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && name.trim()) next();
              }}
            />
            <datalist id="guide-cities">
              {availableCities.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </label>
        )}
        <div className="guide-controls">
          {step > 0 && (
            <button type="button" className="guide-back" aria-label="Назад" onClick={() => setStep(step - 1)}>
              <ArrowLeft size={20} />
            </button>
          )}
          <button className="guide-next" type="button" onClick={next} disabled={choosing && !name.trim()}>
            {last ? (choosing ? "На поле" : "Всё понятно") : "Дальше"}
            <ArrowRight size={19} />
          </button>
        </div>
        {last ? (
          <Link className="guide-skip" to="/?mode=demo" onClick={onClose}>
            <Gamepad2 size={18} />
            Попробовать демо
          </Link>
        ) : (
          <button className="guide-skip" type="button" onClick={onClose}>
            Пропустить
          </button>
        )}
      </div>
    </ModalSheet>
  );
}
