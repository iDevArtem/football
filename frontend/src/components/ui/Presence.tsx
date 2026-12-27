import { createContext, isValidElement, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { prefersReducedMotion } from "../home/homeUtils";

const Leaving = createContext(false);
export const useLeaving = () => useContext(Leaving);

// Keep only the last committed content while it fades. No duplicate forms or
// dialogs on a quick re-open, and no delay before updating the owner's state.
export function Presence({ children }: { children: ReactNode }) {
  const previous = useRef<ReactNode>(null);
  const [present, setPresent] = useState(!!children);
  const visible = !!children;
  const leaving = useLeaving() || !visible;
  useLayoutEffect(() => {
    if (children) previous.current = children;
  });
  useLayoutEffect(() => {
    if (visible) {
      setPresent(true);
      return;
    }
    if (!present) return;
    function finish() {
      previous.current = null;
      setPresent(false);
    }
    if (prefersReducedMotion()) return finish();
    // Leave one paint after --ui-out (130ms), even if animationend never fires.
    const timer = window.setTimeout(finish, 150);
    return () => window.clearTimeout(timer);
  }, [visible, present]);

  if (!children && !present) return null;
  return <Leaving.Provider value={leaving}>{children || previous.current}</Leaving.Provider>;
}

export function useExitProps() {
  return useLeaving() ? { "data-leaving": true, inert: "" } : {};
}

// Wide boards swap absolute-positioned previews in place. Keep at most one
// outgoing key, so a rapid series of selections cannot accumulate old cards.
export function PreviewSlot({ children }: { children: ReactNode }) {
  const key = isValidElement(children) ? children.key ?? "preview" : null;
  const [keys, setKeys] = useState([key]);
  if (key !== keys[0]) {
    setKeys([key, keys[0]]);
  }
  return keys.map((id) => id !== null && (
    <Presence key={id}>{id === key && children}</Presence>
  ));
}

export function PreviewCard(props: React.ComponentPropsWithoutRef<"article">) {
  return <article {...props} {...useExitProps()} />;
}

function Fold({ children }: { children: ReactNode }) {
  return (
    <div className="ui-fold" {...useExitProps()}>
      <div>{children}</div>
    </div>
  );
}

export function Disclosure({ open, children }: { open: boolean; children: ReactNode }) {
  return <Presence>{open && <Fold>{children}</Fold>}</Presence>;
}
