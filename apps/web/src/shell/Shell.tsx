import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Me } from "../api.js";
import { navFor } from "./nav.js";

export function Shell({ me }: { me: Me }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const items = navFor(me.member.role);
  const counts = useQuery({ queryKey: ["inbox", "count"], queryFn: () => api<Record<"needsYou" | "runs" | "conversations" | "maps", number>>("/api/me/counts"), refetchInterval: 5000 });

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    qc.clear();
    await navigate({ to: "/login" });
  }

  return (
    <div className="a-shell">
      <nav className="a-rail" aria-label="Main">
        <div className="a-brand">one-loop</div>
        <Link to="/raise" className="raise-btn">
          <button className="primary wide">＋ Raise</button>
        </Link>
        {items.map((item) => (
          <Link key={item.to} to={item.to} className="a-nav" activeProps={{ className: "a-nav on" }} activeOptions={{ exact: item.to === "/" }}>
            <span className="grow">{item.label}</span>
            {item.count === "needsYou" && (counts.data?.needsYou ?? 0) > 0 && (
              <span className="badge" aria-label={`${counts.data?.needsYou} need you`}>
                {counts.data?.needsYou}
              </span>
            )}
            {item.count && item.count !== "needsYou" && (counts.data?.[item.count] ?? 0) > 0 && (
              <span className="quiet-count" aria-label={`${counts.data?.[item.count]} yours`}>
                {counts.data?.[item.count]}
              </span>
            )}
          </Link>
        ))}
        <div className="grow" />
        <div className="rail-me small muted">
          <div>
            {me.member.displayName} · <span className="role">{me.member.role}</span>
          </div>
          <button className="ghost small" onClick={() => void logout()}>
            Log out
          </button>
        </div>
      </nav>
      <main className="a-main">
        {me.alerts.map((a) => (
          <div key={a.kind} className="admin-banner" role="alert">
            {a.text} <Link to={a.kind === "pause-all" ? "/admin/runs" : "/admin/status"}>{a.kind === "pause-all" ? "Runs control" : "Status"}</Link>
          </div>
        ))}
        <Outlet />
      </main>
    </div>
  );
}
