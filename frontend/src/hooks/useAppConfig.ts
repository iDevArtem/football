// frontend/src/hooks/useAppConfig.ts
import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";
import type { AppPublicConfig, AuthProviders } from "../types/domain";

interface AppConfigState extends AppPublicConfig {
  loaded: boolean;
}

const DEFAULT_PROVIDERS: AuthProviders = {
  login: true,
  password: true,
  email: true,
  google: false,
  telegram: true,
};

const DEFAULT_CONFIG: AppConfigState = {
  bot_username: (import.meta as any).env?.VITE_BOT_USERNAME || "mini_football_robot",
  webapp_url: "https://football.idev.wtf",
  google_client_id: "",
  providers: DEFAULT_PROVIDERS,
  loaded: false,
};

export function useAppConfig() {
  const [config, setConfig] = useState<AppConfigState>(DEFAULT_CONFIG);

  useEffect(() => {
    let cancelled = false;
    apiRequest<AppPublicConfig>("/auth/config")
      .then((data) => {
        if (cancelled) return;
        if (data && typeof data === "object") {
          setConfig({
            bot_username: data.bot_username || DEFAULT_CONFIG.bot_username,
            webapp_url: data.webapp_url || DEFAULT_CONFIG.webapp_url,
            google_client_id: data.google_client_id || "",
            providers: data.providers
              ? {
                  login: data.providers.login ?? true,
                  password: data.providers.password ?? true,
                  email: data.providers.email ?? true,
                  google: Boolean(data.providers.google),
                  telegram: Boolean(data.providers.telegram),
                }
              : {
                  login: true,
                  password: true,
                  email: true,
                  google: Boolean((data.google_client_id || "").trim()),
                  telegram: Boolean((data.bot_username || "").trim()),
                },
            loaded: true,
          });
        } else {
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
