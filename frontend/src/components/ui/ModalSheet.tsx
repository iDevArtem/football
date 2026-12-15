import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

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

export function ModalSheet({
  open,
  onClose,
  wide = false,
  className,
  title,
  ariaLabel,
  children,
}: ModalSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const openRef = useRef(open);
  const unmountedRef = useRef(false);
  const closingRef = useRef(false);
  const pointerStartedInsideRef = useRef(false);

  openRef.current = open;

  const requestClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    queueMicrotask(() => {
      closingRef.current = false;
    });
    onClose();
  };

  useEffect(() => {
    unmountedRef.current = false;
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      dialog.scrollTop = 0;
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      unmountedRef.current = true;
      if (dialog?.open) {
        dialog.close();
      }
    };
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
      id={open ? "sheet" : undefined}
      ref={dialogRef}
      className={[wide ? "wide" : "", className || ""].filter(Boolean).join(" ") || undefined}
      aria-labelledby={title ? titleId : undefined}
      aria-label={!title ? ariaLabel : undefined}
      {...({ closedby: "any" } as Record<string, string>)}
      onPointerDown={handlePointerDown}
      onClick={handleDialogClick}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClose={() => {
        if (
          !unmountedRef.current &&
          openRef.current &&
          !dialogRef.current?.open
        ) {
          requestClose();
        }
      }}
    >
      {open ? (
        <>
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
        </>
      ) : null}
    </dialog>
  );
}
