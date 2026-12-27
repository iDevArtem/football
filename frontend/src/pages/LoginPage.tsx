import { EntryForm } from "../components/entry/EntryForm";
import { useAuth } from "../hooks/useAuth";

export function LoginPage() {
  const { loginWithCredentials } = useAuth();
  return <EntryForm submit={loginWithCredentials} />;
}
