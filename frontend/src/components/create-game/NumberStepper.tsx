// frontend/src/components/create-game/NumberStepper.tsx
import { Minus, Plus } from "lucide-react";

export interface NumberStepperProps {
  id?: string;
  name: string;
  label: string;
  value: string;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (nextValue: string) => void;
}

export function NumberStepper({
  id,
  name,
  label,
  value,
  min,
  max,
  step = 1,
  disabled = false,
  onChange,
}: NumberStepperProps) {
  const numeric = Number(value);
  const current = Number.isFinite(numeric) ? numeric : min;

  const handleStep = (delta: number) => {
    const base = Number.isFinite(numeric) ? Math.trunc(numeric) : min;
    const clamped = Math.min(max, Math.max(min, base + delta));
    onChange(String(clamped));
  };

  return (
    <div className="cg-stepper">
      <button
        type="button"
        className="cg-stepper-btn"
        aria-label={`Уменьшить: ${label}`}
        disabled={disabled || current <= min}
        onClick={() => handleStep(-step)}
      >
        <Minus size={14} strokeWidth={2.4} aria-hidden="true" />
      </button>

      <input
        id={id}
        type="number"
        inputMode="numeric"
        name={name}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        required
      />

      <button
        type="button"
        className="cg-stepper-btn"
        aria-label={`Увеличить: ${label}`}
        disabled={disabled || current >= max}
        onClick={() => handleStep(step)}
      >
        <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}
