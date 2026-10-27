import { Link, Outlet } from "@tanstack/react-router";

export const ADMIN_PAGES = [
  { to: "/admin/members", label: "Members" },
  { to: "/admin/repositories", label: "Repositories" },
  { to: "/admin/harnesses", label: "Harnesses and models" },
  { to: "/admin/capacity", label: "Capacity" },
  { to: "/admin/runs", label: "Runs control" },
  { to: "/admin/retention", label: "Retention" },
  { to: "/admin/status", label: "Status" },
  { to: "/admin/audit", label: "Audit" },
  { to: "/admin/starter-loops", label: "Starter Loops" },
] as const;

export function AdminLayout() {
  return (
    <div className="screen">
      <h1>Admin</h1>
      <nav className="tabs" aria-label="Admin">
        {ADMIN_PAGES.map((p) => (
          <Link key={p.to} to={p.to} className="tab" activeProps={{ className: "tab on" }}>
            {p.label}
          </Link>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
