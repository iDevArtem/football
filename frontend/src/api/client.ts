// frontend/src/api/client.ts
import type { MediaUploadResponse } from "../types/domain";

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

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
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

const AUTH_LOGIN_ENDPOINTS = new Set([
  "/auth/tma",
  "/auth/widget",
  "/auth/telegram-bot/start",
  "/auth/telegram-bot/poll",
  "/auth/login",
  "/auth/register",
  "/auth/google",
]);

async function handleApiResponse<T>(
  res: Response,
  { isLoginEndpoint = false, hasToken = false }: { isLoginEndpoint?: boolean; hasToken?: boolean } = {}
): Promise<T> {
  if (res.status === 401 && !isLoginEndpoint && hasToken) {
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
    throw new ApiError(message, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json();
}

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const normalizedEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const pathOnly = normalizedEndpoint.split("?")[0];
  const isLoginEndpoint = AUTH_LOGIN_ENDPOINTS.has(pathOnly);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token && !isLoginEndpoint) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${API_BASE}${normalizedEndpoint}`;
  const res = await fetch(url, { ...options, headers });

  return handleApiResponse<T>(res, {
    isLoginEndpoint,
    hasToken: Boolean(token),
  });
}

export function resolveMediaUrl(url?: string | null): string | null {
  if (!url) return null;
  if (url.startsWith("/media/")) {
    return `${API_BASE}${url}`;
  }
  return url;
}

export async function uploadMedia(
  blob: Blob,
  scope: "avatar" | "club_logo"
): Promise<MediaUploadResponse> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": blob.type || "image/webp",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${API_BASE}/media/upload?scope=${encodeURIComponent(scope)}`;
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: blob,
  });

  return handleApiResponse<MediaUploadResponse>(res, {
    hasToken: Boolean(token),
  });
}
