// frontend/src/api/client.ts
import { fetchWithLiveReader } from "./liveReader.ts";
import type { MediaUploadResponse } from "../types/domain";

export const API_BASE: string = (
  ((import.meta as any).env?.VITE_API_BASE_URL as string) || ""
).replace(/\/+$/, "");

const LIVE_READ = ((import.meta as any).env?.VITE_LIVE_READ_URL || "").replace(/\/+$/, "");
let onAuthExpiredHandler: (() => void) | null = null;

export function registerAuthExpiredHandler(handler: (() => void) | null) {
  onAuthExpiredHandler = handler;
}

// Telegram WebViews can share storage between accounts. Authenticate each launch.
let miniAppSession: { token: string | null } | null = null;

export function startMiniAppSession() {
  miniAppSession = { token: null };
}

export function getToken(): string | null {
  if (miniAppSession) return miniAppSession.token;
  return localStorage.getItem("football_jwt");
}

export function setToken(token: string) {
  if (miniAppSession) {
    miniAppSession.token = token;
    return;
  }
  localStorage.setItem("football_jwt", token);
}

export function clearToken() {
  if (miniAppSession) {
    miniAppSession.token = null;
    return;
  }
  localStorage.removeItem("football_jwt");
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function formatErrorDetail(detail: any, fallback: string): string {
  if (!detail) return fallback;
  if (detail === "Access denied to private game") return "Эта игра доступна только по приглашению.";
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

function responseMessage(status: number): string {
  switch (status) {
    case 401: return "Войдите в аккаунт ещё раз.";
    case 403: return "Для этого действия нет доступа.";
    case 404: return "Не удалось найти данные. Проверьте ссылку.";
    case 422: return "Проверьте заполненные поля.";
    case 429: return "Слишком много запросов. Подождите немного.";
    default: return status >= 500
      ? "Сервис временно недоступен. Попробуйте позже."
      : "Не удалось выполнить запрос. Попробуйте ещё раз.";
  }
}

function connectionError(error: unknown): never {
  if (error instanceof TypeError) {
    throw new TypeError("Нет связи с сервером. Проверьте подключение к интернету.");
  }
  throw error;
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
  requestToken: string | null
): Promise<T> {
  if (res.status === 401 && requestToken && requestToken === getToken()) {
    clearToken();
    if (onAuthExpiredHandler) {
      onAuthExpiredHandler();
    }
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => null);
    const message = formatErrorDetail(errorData?.detail, responseMessage(res.status));
    throw new ApiError(message, res.status, typeof errorData?.code === "string" ? errorData.code : undefined);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json();
}

let pendingWrites = 0;

export function hasPendingWrites() {
  return pendingWrites > 0;
}

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const normalizedEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const pathOnly = normalizedEndpoint.split("?")[0];
  const token = AUTH_LOGIN_ENDPOINTS.has(pathOnly) ? null : getToken();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const writing = !/^(GET|HEAD)$/i.test(options.method ?? "GET");
  if (writing) pendingWrites++;
  try {
    const res = await fetchWithLiveReader(API_BASE, LIVE_READ, normalizedEndpoint, { ...options, headers })
      .catch(connectionError);
    return await handleApiResponse<T>(res, token);
  } finally {
    if (writing) pendingWrites--;
  }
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
  scope: "avatar" | "club_logo" | "venue"
): Promise<MediaUploadResponse> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": blob.type || "image/webp",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${API_BASE}/media/upload?scope=${encodeURIComponent(scope)}`;
  pendingWrites++;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: blob,
    }).catch(connectionError);
    return await handleApiResponse<MediaUploadResponse>(res, token);
  } finally {
    pendingWrites--;
  }
}
