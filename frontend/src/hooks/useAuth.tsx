// frontend/src/hooks/useAuth.tsx
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  apiRequest,
  clearToken,
  getToken,
  registerAuthExpiredHandler,
  setToken,
} from "../api/client";
import type { AuthResponse, User } from "../types/domain";
import { useTelegram } from "./useTelegram";

export type { User } from "../types/domain";

interface AuthContextType {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  loginWithEmail: (email: string, password: string) => Promise<User>;
  registerWithEmail: (email: string, password: string, displayName: string) => Promise<User>;
  loginWithGoogle: (idToken: string) => Promise<User>;
  loginWithWidget: (data: any) => Promise<User>;
  completeAuthSession: (res: AuthResponse) => User;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const { isTma, initData, hapticNotification } = useTelegram();

  useEffect(() => {
    registerAuthExpiredHandler(() => {
      setUser(null);
    });
    return () => registerAuthExpiredHandler(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      if (isTma && initData && !getToken()) {
        const res = await apiRequest<AuthResponse>("/auth/tma", {
          method: "POST",
          body: JSON.stringify({ init_data: initData }),
        });
        setToken(res.access_token);
        setUser(res.user);
        return;
      }
      const userData = await apiRequest<User>("/auth/me");
      setUser(userData);
    } catch {
      setUser(null);
      clearToken();
    } finally {
      setLoading(false);
    }
  }, [isTma, initData]);

  useEffect(() => {
    let cancelled = false;
    const initAuth = async () => {
      // 1. If in Telegram Mini App and initData present, auto-authenticate
      if (isTma && initData) {
        try {
          const res = await apiRequest<AuthResponse>("/auth/tma", {
            method: "POST",
            body: JSON.stringify({ init_data: initData }),
          });
          if (!cancelled) {
            setToken(res.access_token);
            setUser(res.user);
            setLoading(false);
          }
          return;
        } catch (err) {
          console.error("TMA auth failed, falling back to stored token if present", err);
        }
      }

      // 2. If token in localStorage, verify with /auth/me
      if (getToken()) {
        if (!cancelled) {
          await refreshUser();
        }
      } else if (!cancelled) {
        setLoading(false);
      }
    };

    initAuth();
    return () => {
      cancelled = true;
    };
  }, [isTma, initData, refreshUser]);

  const applyAuthSuccess = useCallback(
    (res: AuthResponse): User => {
      setToken(res.access_token);
      setUser(res.user);
      setLoading(false);
      hapticNotification("success");
      return res.user;
    },
    [hapticNotification]
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string): Promise<User> => {
      try {
        const res = await apiRequest<AuthResponse>("/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        return applyAuthSuccess(res);
      } catch (err) {
        hapticNotification("error");
        throw err;
      }
    },
    [applyAuthSuccess, hapticNotification]
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName: string): Promise<User> => {
      try {
        const res = await apiRequest<AuthResponse>("/auth/register", {
          method: "POST",
          body: JSON.stringify({ email, password, display_name: displayName }),
        });
        return applyAuthSuccess(res);
      } catch (err) {
        hapticNotification("error");
        throw err;
      }
    },
    [applyAuthSuccess, hapticNotification]
  );

  const loginWithGoogle = useCallback(
    async (idToken: string): Promise<User> => {
      try {
        const res = await apiRequest<AuthResponse>("/auth/google", {
          method: "POST",
          body: JSON.stringify({ id_token: idToken }),
        });
        return applyAuthSuccess(res);
      } catch (err) {
        hapticNotification("error");
        throw err;
      }
    },
    [applyAuthSuccess, hapticNotification]
  );

  const loginWithWidget = useCallback(
    async (data: any): Promise<User> => {
      try {
        const res = await apiRequest<AuthResponse>("/auth/widget", {
          method: "POST",
          body: JSON.stringify(data),
        });
        return applyAuthSuccess(res);
      } catch (err) {
        hapticNotification("error");
        throw err;
      }
    },
    [applyAuthSuccess, hapticNotification]
  );

  const logout = useCallback(() => {
    clearToken();
    setUser(null);
  }, []);

  const isAdmin = Boolean(user?.is_super_admin || user?.role === "admin");

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        loginWithWidget,
        completeAuthSession: applyAuthSuccess,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
