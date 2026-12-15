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
          setErrorMsg(
            err?.message || "Ссылка подтверждения недействительна или устарела"
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, refreshUser]);

  return (
    <div className="auth">
      <section className="panel stack">
        <span className="eyebrow">Футбол 5×5</span>

        {status === "loading" ? (
          <>
            <h1>Проверьте почту</h1>
            <div className="callout stack">
              <span className="blue">
                <Loader2
                  size={28}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </span>
              <b>Подтверждаем email...</b>
              <p className="muted">
                Проверяем ссылку подтверждения, пожалуйста подождите.
              </p>
            </div>
          </>
        ) : null}

        {status === "success" ? (
          <>
            <h1>Email подтверждён</h1>
            <div className="callout stack">
              <span className="green">
                <CheckCircle2
                  size={28}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </span>
              <p>
                Ваш адрес электронной почты успешно подтверждён. Теперь вы
                можете создавать клубы и управлять профилем.
              </p>
            </div>
            <Link to={user ? "/cabinet" : "/login"} className="btn primary">
              {user ? "Перейти в кабинет" : "Войти в аккаунт"}
            </Link>
          </>
        ) : null}

        {status === "error" ? (
          <>
            <h1>Ошибка проверки</h1>
            <p role="alert" className="red">
              {errorMsg}
            </p>
            <Link to="/cabinet" className="btn secondary">
              Перейти в кабинет
            </Link>
            <Link to="/login" className="btn ghost">
              Вернуться ко входу
            </Link>
          </>
        ) : null}
      </section>
    </div>
  );
}
