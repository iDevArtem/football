import { Plus } from "lucide-react";

export interface HexagonActionButtonProps {
  onClick: () => void;
  ariaLabel?: string;
}

export function HexagonActionButton({
  onClick,
  ariaLabel = "Создать игру",
}: HexagonActionButtonProps) {
  return (
    <div className="dk-create-slot">
      <svg
        className="dk-create-cradle"
        viewBox="0 0 180 34"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="dk-cradle-gold" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ffda5d" />
            <stop offset="50%" stopColor="#d79634" />
            <stop offset="100%" stopColor="#ffda5d" />
          </linearGradient>
        </defs>
        <polygon
          points="0,0 180,0 162,2 138,31 42,31 18,2"
          fill="#120b21"
        />
        <polyline
          points="0,1.5 18,1.5 42,31 138,31 162,1.5 180,1.5"
          fill="none"
          stroke="url(#dk-cradle-gold)"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
      </svg>

      <button
        type="button"
        className="dk-create"
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={onClick}
      >
        <span>
          <Plus size={40} strokeWidth={2.5} className="i" aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}
