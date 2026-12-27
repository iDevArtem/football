import { EntryForm } from "../components/entry/EntryForm";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { passwordHint, validUsername } from "../utils/authErrors";

export function RegisterPage() {
  const { limits } = useAppConfig();
  const { registerWithLogin } = useAuth();

  async function register(username: string, password: string) {
    if (!validUsername(username, limits)) {
      throw new Error(
        username.includes("..")
          ? "Уберите две точки подряд из логина."
          : "Проверьте длину логина и допустимые символы.",
      );
    }
    if (limits && Array.from(password).length < limits.min_password_length) {
      throw new Error(passwordHint(limits));
    }
    return registerWithLogin(username, password);
  }

  return <EntryForm register limits={limits} submit={register} />;
}
