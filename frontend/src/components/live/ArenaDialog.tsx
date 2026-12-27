import { type ReactNode, useEffect, useRef } from "react";

export function ArenaDialog({
  label,
  back,
  children,
}: {
  label: string;
  back: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="arena-dialog lv"
      aria-label={label}
      onClose={(e) => {
        const el = e.currentTarget;
        if (e.target !== el || el.open || !el.isConnected) return;
        // Telegram's back button may close a native dialog directly.
        el.showModal();
        back();
      }}
      onCancel={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          back();
        }
      }}
    >
      {children}
    </dialog>
  );
}
