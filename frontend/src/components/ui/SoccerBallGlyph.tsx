export function SoccerBallGlyph({ size = 54 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">
      <circle cx="24" cy="24" r="20" stroke="currentColor" fill="none" strokeWidth="3.4" />
      <path d="m24 14 9 7-3.5 10.5h-11L15 21ZM14 7l10-3 9 3-9 3zm-9 9 5 1-1 8-5 4zm38 0-5 1 1 8 5 4zM9 36l8 1 3 6-6-1zm30 0-8 1-3 6 6-1z" />
      <path d="M24 9v7M8 19l9 3m23-3-9 3m-12 8-4 9m14-9 4 9" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}
