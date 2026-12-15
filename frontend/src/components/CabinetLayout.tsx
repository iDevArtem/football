// frontend/src/components/CabinetLayout.tsx
import type { ReactNode } from "react";
import { Outlet } from "react-router-dom";

export function CabinetLayout({ children }: { children?: ReactNode }) {
  return (
    <div className="layout content cab">
      <main>{children ?? <Outlet />}</main>
    </div>
  );
}
