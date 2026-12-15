import { registerSW } from "virtual:pwa-register";

export function registerPwa(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }

  registerSW({
    immediate: true,
    onRegisteredSW(_swScriptUrl, registration) {
      if (!registration) return;

      const checkUpdate = () => {
        if (document.visibilityState === "visible" && navigator.onLine) {
          registration.update().catch(() => {});
        }
      };

      document.addEventListener("visibilitychange", checkUpdate);
    },
  });
}
