import { useState, useEffect } from "react";
import { apiRequest } from "../api/client";

interface AppConfig {
  bot_username: string;
  webapp_url: string;
  loaded: boolean;
}

const DEFAULT_CONFIG: AppConfig = {
  bot_username: (import.meta as any).env?.VITE_BOT_USERNAME || "mini_football_robot",
  webapp_url: "https://football.idev.wtf",
  loaded: false,
};

export function useAppConfig() {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ bot_username: string; webapp_url: string }>("/api/auth/config")
      .then((data) => {
        if (!cancelled && data && data.bot_username) {
          setConfig({
            bot_username: data.bot_username,
            webapp_url: data.webapp_url || DEFAULT_CONFIG.webapp_url,
            loaded: true,
          });
        } else if (!cancelled) {
          setConfig((prev) => ({ ...prev, loaded: true }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConfig((prev) => ({ ...prev, loaded: true }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return config;
}
