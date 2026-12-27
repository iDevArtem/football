import "./lobby-art.css";

const tiles = { warmup: 0, bench: 1, manage: 2, player: 3, attendance: 4, empty: 5 };
export type LobbyScene = keyof typeof tiles;

export function LobbyArt({ scene, label }: { scene: LobbyScene; label?: string }) {
  const tile = tiles[scene];
  return (
    <div key={scene} className="lobby-art" data-art={scene} aria-hidden="true">
      <div style={{ backgroundPosition: (tile % 3) * 50 + "% " + Math.floor(tile / 3) * 100 + "%" }} />
      {label && <b>{label}</b>}
    </div>
  );
}
