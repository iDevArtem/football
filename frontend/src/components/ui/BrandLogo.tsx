export interface BrandLogoProps {
  onClick?: () => void;
}

export function BrandLogo({ onClick }: BrandLogoProps) {
  return (
    <button
      type="button"
      className="brand"
      onClick={onClick}
      aria-label="Футбол 5 на 5. На главную"
    >
      <svg
        width="90"
        height="43"
        viewBox="0 0 108 48"
        fill="currentColor"
        aria-hidden="true"
      >
        <g transform="translate(10 4) skewX(-14)">
          <path d="M0 0H34V9H11L10 15H28L34 20V33L27 40H0V31H22L24 29V25L22 23H0Z" />
          <path d="M70 0H104V9H81L80 15H98L104 20V33L97 40H70V31H92L94 29V25L92 23H70Z" />
          <path
            fill="var(--lime)"
            d="M36 7H47L52 14 58 7H68L57 20 68 34H57L52 27 46 34H36L47 20Z"
          />
        </g>
      </svg>
    </button>
  );
}
