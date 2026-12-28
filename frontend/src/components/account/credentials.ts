import type { FieldLimits } from "../../types/domain";
import { passwordHint, usernameHint, validUsername } from "../../utils/authErrors.ts";

export type CredentialMode = "login" | "email" | "password";

export function credentialRequest(
  mode: CredentialMode,
  form: FormData,
  hasPassword: boolean,
  limits?: FieldLimits,
) {
  const value = (key: string) => String(form.get(key) ?? "");
  if (mode === "email") {
    const email = value("email").trim();
    if (!email) return "Введите email";
    return { path: "/auth/link/email", body: { email } };
  }

  const username = value("username").trim();
  const current = value("current");
  const password = value("password");
  if (mode === "login") {
    if (!validUsername(username, limits)) return usernameHint(limits);
    if (hasPassword) return { path: "/auth/link/login", body: { username } };
  } else if (hasPassword && !current) {
    return "Введите текущий пароль";
  }
  if (!password || (limits && Array.from(password).length < limits.min_password_length)) {
    return passwordHint(limits);
  }
  if (mode === "login") return { path: "/auth/link/login", body: { username, password } };
  if (password !== value("confirm")) return "Пароли не совпадают";
  return {
    path: "/auth/change-password",
    body: { new_password: password, ...(hasPassword && { current_password: current }) },
  };
}
