import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getTelegramWebApp } from "../utils/pwa";

export function useTelegramShell() {
  const tg = getTelegramWebApp();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const started = useRef(false);

  useLayoutEffect(() => {
    if (!tg) return;
    const root = document.documentElement;
    root.classList.add("intg");
    if (!started.current) {
      started.current = true;
      const color = getComputedStyle(root).getPropertyValue("--gm-ground").trim();
      if (tg.isVersionAtLeast("6.1")) tg.setBackgroundColor(color);
      if (tg.isVersionAtLeast("6.9")) tg.setHeaderColor(color);
      if (tg.isVersionAtLeast("7.10")) tg.setBottomBarColor(color);
      tg.ready();
      tg.expand();
    }
    return () => root.classList.remove("intg");
  }, [tg]);

  useEffect(() => {
    if (!tg?.isVersionAtLeast("6.1")) return;
    const back = tg.BackButton;
    const syncButton = () => {
      if (pathname !== "/" || document.querySelector("dialog[open]")) back.show();
      else back.hide();
    };
    const goBack = () => {
      // A sheet can be opened over the full-screen LIVE dialog.
      const dialogs = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
      const dialog = document.activeElement?.closest<HTMLDialogElement>("dialog[open]") ??
        dialogs[dialogs.length - 1];
      if (dialog) {
        // Use the same cancellable dismissal as Escape, including the exit transition.
        if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
      } else if (window.history.state?.idx > 0) {
        navigate(-1);
      } else {
        navigate("/", { replace: true });
      }
    };
    syncButton();
    back.onClick(goBack);
    const observer = new MutationObserver(syncButton);
    observer.observe(document.body, { subtree: true, attributeFilter: ["open"] });
    return () => {
      observer.disconnect();
      back.offClick(goBack);
    };
  }, [tg, pathname, navigate]);

  useEffect(() => {
    if (!tg) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const updateViewport = () => {
      const style = document.documentElement.style;
      if (viewport && viewport.scale === 1 && viewport.height < window.innerHeight) {
        style.setProperty("--gm-visual-height", `${viewport.height + viewport.offsetTop}px`);
      } else {
        style.removeProperty("--gm-visual-height");
      }
      checkFocus();
    };
    const checkFocus = () => {
      cancelAnimationFrame(frame);
      // Telegram updates its CSS variables just after the viewport event.
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (viewport && viewport.scale !== 1) return;
        if (!(field instanceof HTMLElement) || !field.matches("input, textarea, select")) return;
        const rect = field.getBoundingClientRect();
        const top = viewport?.offsetTop ?? 0;
        const bottom = top + (viewport?.height ?? window.innerHeight);
        const dock = field.closest("dialog") ? null : document.querySelector(".consoleDock");
        const limit = Math.min(
          bottom,
          tg.viewportStableHeight,
          dock?.getBoundingClientRect().top ?? bottom
        );
        const safeTop = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
        if (rect.bottom > limit - 8 || rect.top < top + safeTop) {
          field.scrollIntoView({ block: "center", behavior: "instant" });
        }
      });
    };
    updateViewport();
    document.addEventListener("focusin", checkFocus);
    viewport?.addEventListener("resize", updateViewport);
    tg.onEvent("viewportChanged", checkFocus);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", checkFocus);
      viewport?.removeEventListener("resize", updateViewport);
      document.documentElement.style.removeProperty("--gm-visual-height");
      tg.offEvent("viewportChanged", checkFocus);
    };
  }, [tg]);
}
