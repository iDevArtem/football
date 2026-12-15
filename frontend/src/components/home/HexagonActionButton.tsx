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
  );
}
