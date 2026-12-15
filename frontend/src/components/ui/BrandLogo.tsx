export interface BrandLogoProps {
  onClick?: () => void;
}

export function BrandLogo({ onClick }: BrandLogoProps) {
  return (
    <button
      type="button"
      className="brand"
      onClick={onClick}
      aria-label="Футбол. На главную"
    >
      <svg
        className="brandIcon"
        width="32"
        height="32"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="16"
          cy="16"
          r="13.5"
          stroke="currentColor"
          strokeWidth="2.4"
        />
        <polygon
          points="16,9.5 21.8,13.7 19.6,20.5 12.4,20.5 10.2,13.7"
          fill="var(--lime)"
        />
        <path
          d="M16 9.5V2.8M21.8 13.7L28.2 11.4M19.6 20.5L23.8 26.5M12.4 20.5L8.2 26.5M10.2 13.7L3.8 11.4"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <span className="brandWord">ФУТБОЛ</span>
    </button>
  );
}
