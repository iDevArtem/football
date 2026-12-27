import { LoadingState } from "../ui/Feedback";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import type { FieldLimits, User } from "../../types/domain";
import { formatAuthError, passwordHint, usernameHint } from "../../utils/authErrors";
import { SocialAuthButtons } from "../SocialAuthButtons";
import { entryLink, resumeText, sanitizeNextPath } from "./entry";

export function PasswordField({
  id,
  name,
  label = "Пароль",
  value,
  onChange,
  limits,
  current,
  confirm,
  next,
  forgot,
}: {
  id: string;
  name: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  limits?: FieldLimits;
  current?: boolean;
  confirm?: boolean;
  next?: boolean;
  forgot?: string;
}) {
  const [shown, show] = useState(false);
  const toggle = shown ? "Скрыть пароль" : "Показать пароль";
  const hint = !current && !confirm && limits?.min_password_length ? passwordHint(limits) : "";
  return (
    <div className="entry-field">
      <div className="entry-label">
        <label htmlFor={id}>{label}</label>
        {forgot && <Link to={forgot}>Забыли пароль?</Link>}
      </div>
      <div className="entry-password">
        <input
          id={id}
          name={name}
          value={value}
          type={shown ? "text" : "password"}
          required
          autoComplete={current ? "current-password" : "new-password"}
          enterKeyHint={next ? "next" : "done"}
          placeholder={current ? "Введите пароль" : confirm ? "Повторите пароль" : "Новый пароль"}
          minLength={current ? undefined : limits?.min_password_length}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={hint ? id + "-hint" : undefined}
        />
        <button
          type="button"
          aria-label={toggle}
          title={toggle}
          aria-controls={id}
          aria-pressed={shown}
          onClick={() => show(!shown)}
        >
          {shown ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </div>
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}

export function EntryForm({
  register = false,
  limits,
  submit,
}: {
  register?: boolean;
  limits?: FieldLimits;
  submit: (identifier: string, password: string) => Promise<User>;
}) {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const next = params.get("next");
  const target = sanitizeNextPath(next);
  const context = resumeText(target);
  const [identifier, changeIdentifier] = useState("");
  const [password, changePassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const loginId = register ? "register-username" : "login-identifier";
  const submitLabel = register ? "Зарегистрироваться" : "Войти";

  if (loading) return <LoadingState>Проверяем вход…</LoadingState>;
  if (user) return <Navigate to={target} replace />;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const clean = identifier.trim();
    if (!clean || !password) {
      setError(register ? "Придумайте логин и пароль." : "Введите логин или почту и пароль.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      await submit(clean, password);
    } catch (err) {
      setError(
        formatAuthError(err, register ? "Не удалось завершить регистрацию" : "Неверный логин или пароль"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <h1>{register ? "Регистрация" : "Вход в игру"}</h1>
      {context && <p className="entry-resume">{context}</p>}
      <SocialAuthButtons onError={setError} />
      {error && (
        <p role="alert" ref={alert}>
          {error}
        </p>
      )}
      <form onSubmit={send} onChange={() => setError("")}>
        <div className="entry-field">
          <label htmlFor={loginId}>{register ? "Логин" : "Логин или почта"}</label>
          <input
            id={loginId}
            name={register ? "username" : "identifier"}
            type="text"
            required
            autoComplete="username"
            spellCheck={false}
            autoCapitalize="none"
            enterKeyHint="next"
            placeholder={register ? "alex_99" : "Логин или email"}
            minLength={limits?.min_username_length}
            maxLength={limits?.max_username_length}
            aria-describedby={register ? "register-username-hint" : undefined}
            value={identifier}
            onChange={(event) => changeIdentifier(event.target.value)}
          />
          {register && (
            <small id="register-username-hint">
              {limits && (
                <span className="entry-short-hint" aria-hidden="true">
                  От {limits.min_username_length} до {limits.max_username_length} символов
                </span>
              )}
              <span>{usernameHint(limits)}</span>
            </small>
          )}
        </div>
        <PasswordField
          id={register ? "register-password" : "login-password"}
          name="password"
          value={password}
          onChange={changePassword}
          limits={limits}
          current={!register}
          forgot={!register ? entryLink("/reset-password", next) : undefined}
        />
        <button type="submit" className="entry-primary" disabled={submitting}>
          {submitting ? (
            <>
              <LoaderCircle size={20} />
              {register ? "Создаём аккаунт…" : "Входим…"}
            </>
          ) : (
            <>
              {submitLabel}
              <ArrowRight size={20} />
            </>
          )}
        </button>
      </form>
      <p className="entry-switch">
        <span>{register ? "Уже есть аккаунт?" : "Впервые здесь?"}</span>
        <Link to={entryLink(register ? "/login" : "/register", next)}>
          {register ? "Войти" : "Регистрация"}
        </Link>
      </p>
    </>
  );
}
