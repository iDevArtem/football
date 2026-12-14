// frontend/src/pages/VerifyEmailPage.tsx
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { apiRequest, getToken } from "../api/client";
import { useAuth } from "../hooks/useAuth";

const verifyEmailRequestCache = new Map<string, Promise<unknown>>();

function verifyEmailOnce(token: string): Promise<unknown> {
  const existing = verifyEmailRequestCache.get(token);
  if (existing) {
    return existing;
  }
  if (verifyEmailRequestCache.size > 50) {
    verifyEmailRequestCache.clear();
  }
  const req = apiRequest("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
  verifyEmailRequestCache.set(token, req);
  return req;
}

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const { user, refreshUser } = useAuth();
  const token = searchParams.get("token")?.trim() || "";

  const [status, setStatus] = useState<"loading" | "success" | "error">(
    token ? "loading" : "error"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(
    token ? null : "Отсутствует токен подтверждения в ссылке"
  );

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMsg("Отсутствует токен подтверждения в ссылке");
      return;
    }

    let cancelled = false;
    setStatus("loading");
    setErrorMsg(null);

    verifyEmailOnce(token)
      .then(async () => {
        if (getToken()) {
          await refreshUser().catch(() => {});
        }
        if (!cancelled) {
          setStatus("success");
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setStatus("error");
          setErrorMsg(err?.message || "Ссылка подтверждения недействительна или устарела");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, refreshUser]);

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center shadow-2xl space-y-5">
        {status === "loading" && (
          <>
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
            <h2 className="text-lg font-bold text-white">Подтверждаем email...</h2>
            <p className="text-xs text-slate-400">
              Проверяем ссылку подтверждения, пожалуйста подождите.
            </p>
          </>
        )}

        {status === "success" && (
          <>
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-white">Email подтверждён!</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Ваш адрес электронной почты успешно подтверждён. Теперь вы можете создавать клубы и управлять профилем.
              </p>
            </div>
            <Link
              to={user ? "/cabinet" : "/login"}
              className="inline-flex w-full justify-center py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 transition"
            >
              {user ? "Перейти в кабинет" : "Войти в аккаунт"}
            </Link>
          </>
        )}

        {status === "error" && (
          <>
            <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-white">Не удалось подтвердить email</h2>
              <p className="text-xs text-red-400 leading-relaxed">{errorMsg}</p>
            </div>
            <div className="flex flex-col gap-2">
              <Link
                to="/cabinet"
                className="inline-flex w-full justify-center py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition"
              >
                Перейти в кабинет
              </Link>
              <Link
                to="/login"
                className="text-xs text-emerald-400 hover:text-emerald-300 font-medium"
              >
                На страницу входа
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
