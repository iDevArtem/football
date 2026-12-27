import { useLayoutEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Presence, useLeaving } from "./Presence";

export interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  wide?: boolean;
  className?: string;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}

function isOutsideDialog(
  clientX: number,
  clientY: number,
  dialog: HTMLDialogElement
): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

export function ModalSheet(props: ModalSheetProps) {
  return <Presence>{props.open && <Sheet {...props} />}</Presence>;
}

function Sheet({
  onClose,
  wide = false,
  className,
  title,
  ariaLabel,
  children,
}: ModalSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const leaving = useLeaving();
  const closingRef = useRef(false);
  const pointerStartedInsideRef = useRef(false);

  const requestClose = () => {
    if (leaving || closingRef.current) return;
    closingRef.current = true;
    queueMicrotask(() => {
      closingRef.current = false;
    });
    onClose();
  };

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    pointerStartedInsideRef.current = !isOutsideDialog(
      e.clientX,
      e.clientY,
      dialog
    );
  };

  const handleDialogClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    const startedInside = pointerStartedInsideRef.current;
    pointerStartedInsideRef.current = false;
    const nativeLightDismiss =
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype &&
      e.nativeEvent.isTrusted;
    if (nativeLightDismiss || !dialog || e.target !== dialog || startedInside) {
      return;
    }
    if (isOutsideDialog(e.clientX, e.clientY, dialog)) {
      requestClose();
    }
  };

  return (
    <dialog
      id="sheet"
      data-leaving={leaving || undefined}
      {...(leaving ? { inert: "" } : {})}
      ref={dialogRef}
      className={[wide ? "wide" : "", className || ""].filter(Boolean).join(" ") || undefined}
      aria-labelledby={title ? titleId : undefined}
      aria-label={!title ? ariaLabel : undefined}
      {...({ closedby: "any" } as Record<string, string>)}
      onPointerDown={handlePointerDown}
      onClick={handleDialogClick}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        requestClose();
      }}
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (event.target !== dialog || leaving || dialog.open || !dialog.isConnected) return;
        // A direct native close must also respect guarded dismissals.
        dialog.showModal();
        requestClose();
      }}
    >
      <div className="dismiss">
        <button
          type="button"
          className="ib"
          aria-label="Закрыть"
          title="Закрыть"
          onClick={requestClose}
        >
          <X size={20} strokeWidth={1.85} className="i" aria-hidden="true" />
        </button>
      </div>
      <section className="sheetBody">
        {title ? <h2 id={titleId}>{title}</h2> : null}
        {children}
      </section>
    </dialog>
  );
}
