// frontend/src/pages/VerifyEmailPage.tsx
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Loader2 } from "lucide-react";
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

  const [status, setStatus] = useState<"loading" | "success" | "error">(token ? "loading" : "error");
  const [errorMsg, setErrorMsg] = useState<string | null>(
    token ? null : "В ссылке не хватает данных. Откройте письмо и перейдите по полной ссылке.",
  );

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMsg("В ссылке не хватает данных. Откройте письмо и перейдите по полной ссылке.");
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

  if (status === "loading")
    return (
      <>
        <h1>Подтверждение почты</h1>
        <p role="status">
          <Loader2 aria-hidden="true" size={20} /> Проверяем ссылку…
        </p>
      </>
    );

  return (
    <>
      <h1>{status === "success" ? "Почта подтверждена" : "Не удалось подтвердить почту"}</h1>
      {status === "success" ? (
        <div className="entry-success" role="status">
          <CheckCircle2 size={27} />
          <p>Адрес подтверждён. Теперь его можно использовать для восстановления доступа.</p>
        </div>
      ) : (
        <p role="alert">{errorMsg}</p>
      )}
      {user && status === "error" && (
        <Link className="entry-primary" to="/cabinet/profile?tab=account">
          Открыть настройки доступа
        </Link>
      )}
      <Link
        to={user ? "/" : "/login"}
        className={user && status === "error" ? "entry-return" : "entry-primary"}
      >
        {user ? "На поле" : "Войти в игру"}
      </Link>
    </>
  );
}
