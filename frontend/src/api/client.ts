// frontend/src/api/client.ts

export const API_BASE: string = (
  ((import.meta as any).env?.VITE_API_BASE_URL as string) || ""
).replace(/\/+$/, "");

let onAuthExpiredHandler: (() => void) | null = null;

export function registerAuthExpiredHandler(handler: (() => void) | null) {
  onAuthExpiredHandler = handler;
}

export function getToken(): string | null {
  return localStorage.getItem("football_jwt");
}

export function setToken(token: string) {
  localStorage.setItem("football_jwt", token);
}

export function clearToken() {
  localStorage.removeItem("football_jwt");
}

function formatErrorDetail(detail: any, fallback: string): string {
  if (!detail) return fallback;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && typeof item.msg === "string") {
          return item.msg.replace(/^Value error,\s*/i, "");
        }
        return null;
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join("; ");
  }
  if (typeof detail === "object" && typeof detail.message === "string") {
    return detail.message;
  }
  return fallback;
}

const AUTH_LOGIN_ENDPOINTS = new Set(["/api/auth/tma", "/api/auth/widget"]);

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const isLoginEndpoint = AUTH_LOGIN_ENDPOINTS.has(endpoint.split("?")[0]);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token && !isLoginEndpoint) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const normalizedEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = `${API_BASE}${normalizedEndpoint}`;
  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 && !isLoginEndpoint && token) {
    clearToken();
    if (onAuthExpiredHandler) {
      onAuthExpiredHandler();
    }
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({ detail: res.statusText }));
    const message = formatErrorDetail(
      errorData?.detail,
      `Request failed with status ${res.status}`
    );
    throw new Error(message);
  }

  return res.json();
}
