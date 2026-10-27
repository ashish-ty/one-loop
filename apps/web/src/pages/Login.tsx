import { useQuery } from "@tanstack/react-query";
import { api } from "../api.js";

const ERRORS: Record<string, string> = {
  not_invited: "There's no Invite for that account. Ask an Admin to invite your git-host username.",
  removed: "Your access to this Instance was removed.",
  state: "The login took too long or came from somewhere else. Try again.",
  host: "The git host didn't accept the login. Try again.",
};

const HOST_LABEL = { github: "GitHub", gitlab: "GitLab" } as const;

export function Login() {
  const hosts = useQuery({ queryKey: ["auth-hosts"], queryFn: () => api<{ hosts: Array<"github" | "gitlab"> }>("/auth/hosts") });
  const error = new URLSearchParams(window.location.search).get("error");
  return (
    <div className="login">
      <div className="login-card">
        <h1>one-loop</h1>
        <p className="muted">Log in with the git host your company uses.</p>
        {error && (
          <p role="alert" className="c-warn">
            {ERRORS[error] ?? "Login failed."}
          </p>
        )}
        <div className="row">
          {hosts.data?.hosts.map((h) => (
            <a key={h} href={`/auth/login/${h}`}>
              <button className="primary">Log in with {HOST_LABEL[h]}</button>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
