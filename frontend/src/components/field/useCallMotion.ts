import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "../home/homeUtils";

function transition(card: HTMLElement, source: HTMLElement, closing = false) {
  if (!card?.animate || !source || prefersReducedMotion()) return;
  const current = card.getAnimations().find(a => a.id === "call-expand");
  if (closing && current?.playState === "running") {
    current.reverse();
    return current;
  }
  const from = source.getBoundingClientRect();
  const to = card.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height) return;
  const small = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  return card.animate([{ transform: small }, { transform: "none" }], {
    id: "call-expand", duration: 230, easing: "cubic-bezier(.2,.7,.25,1)",
    direction: closing ? "reverse" : "normal", fill: closing ? "both" : "backwards",
  });
}

export function useCallMotion(selected: string | undefined, details: boolean) {
  const field = useRef<HTMLElement>(null);
  const closing = useRef(false);
  const bubble = () => field.current?.querySelector<HTMLElement>(".pitch-bubble");
  const preview = () => field.current?.querySelector<HTMLElement>(".call-preview[data-hidden=true]");
  const sheet = () => field.current?.querySelector<HTMLDialogElement>("dialog.call-details[open]");

  // The pitch measures its bubble in a layout effect. ModalSheet calls showModal later.
  useLayoutEffect(() => {
    const animation = transition(bubble(), preview());
    return () => animation?.cancel();
  }, [selected]);

  useEffect(() => {
    if (!details) return;
    const animation = transition(sheet(), bubble());
    return () => animation?.cancel();
  }, [details]);

  async function collapse(done: () => void, all = false) {
    if (closing.current) return;
    closing.current = true;
    const dialog = sheet();
    const card = bubble();
    const animations: Animation[] = [];
    try {
      if (details && !dialog) return;
      if (dialog) {
        dialog.dataset.closing = "true";
        const animation = transition(dialog, card, true);
        if (animation) {
          animations.push(animation);
          await animation.finished;
        }
      }
      if (!dialog || all) {
        if (dialog) dialog.dataset.closing = "bubble";
        const animation = transition(card, preview(), true);
        if (animation) {
          animations.push(animation);
          await animation.finished;
        }
      }
    } catch {
      // A route or roster update can remove the animated card.
    } finally {
      // Remove the expanded content before releasing the final transform.
      if (field.current && card === bubble()) {
        if (animations.length) flushSync(done);
        else done();
      }
      animations.forEach(animation => animation.cancel());
      if (dialog) delete dialog.dataset.closing;
      closing.current = false;
    }
  }
  return { field, collapse };
}
