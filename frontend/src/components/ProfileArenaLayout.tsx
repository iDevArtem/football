import type { ReactNode } from "react";
import { Outlet } from "react-router-dom";
import "../styles/profile-arena.css";

export function ProfileArenaLayout({ children }: { children?: ReactNode }) {
  return (
    <div className="pa-layer">
      <div className="pa-bg" aria-hidden="true" />
      <main className="pa-main">{children ?? <Outlet />}</main>
    </div>
  );
}
