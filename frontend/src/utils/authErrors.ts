// frontend/src/utils/authErrors.ts

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  USERNAME_ALREADY_EXISTS: "Этот логин уже занят. Выберите другой.",
  USERNAME_ALREADY_SET: "Логин уже задан и не может быть изменён.",
  INVALID_USERNAME:
    "Логин: от 3 до 32 символов, латиница, цифры, _ . - (начинается и заканчивается буквой или цифрой).",
  EMAIL_ALREADY_EXISTS: "Эта почта уже привязана к другому аккаунту.",
  INVALID_EMAIL: "Укажите корректный адрес электронной почты.",
  PASSWORD_REQUIRED: "Укажите пароль (минимум 8 символов).",
  CANNOT_UNLINK_LAST_PROVIDER:
    "Нельзя отвязать единственный способ входа в аккаунт.",
  TELEGRAM_ALREADY_LINKED: "Этот Telegram уже привязан к другому аккаунту.",
  GOOGLE_ALREADY_LINKED: "Этот Google-аккаунт уже привязан к другому профилю.",
  EMAIL_NOT_VERIFIED:
    "Подтвердите электронную почту в профиле, чтобы выполнить это действие.",
  CONTACT_VERIFICATION_REQUIRED:
    "Привяжите Telegram или подтвердите email в профиле, чтобы выполнить это действие.",
  "Invalid login or password": "Неверный логин или пароль.",
  "Current password is incorrect": "Неверный текущий пароль.",
  "Set a login or email first": "Сначала задайте логин или добавьте почту.",
  "User account is inactive": "Аккаунт деактивирован.",
};

export function formatAuthError(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error && err.message && err.message !== "[object Object]"
      ? err.message.trim()
      : "";
  if (!raw) return fallback;
  return AUTH_ERROR_MESSAGES[raw] || raw;
}
