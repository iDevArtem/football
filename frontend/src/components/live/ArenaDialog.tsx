import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useLeaving } from "../ui/Presence";

export function ArenaDialog({
  label,
  className = "arena-dialog lv",
  back,
  children,
}: {
  label: string;
  className?: string;
  back: () => void;
  children: ReactNode;
}) {
  const leaving = useLeaving();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      data-leaving={leaving || undefined}
      {...(leaving ? { inert: "" } : {})}
      className={className}
      aria-label={label}
      onClose={(e) => {
        const el = e.currentTarget;
        if (leaving || e.target !== el || el.open || !el.isConnected) return;
        // Restore the dialog if the owner keeps it open after a native close.
        el.showModal();
        back();
      }}
      onCancel={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          if (!leaving) back();
        }
      }}
    >
      {children}
    </dialog>
  );
}
