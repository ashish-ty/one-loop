import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { LogOut, Menu, Plus, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Wordmark } from "@/components/Logo";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, type Me } from "../api.js";
import { Avatar } from "./Avatar.js";
import { NAV_GROUPS, NAV_ICON } from "./nav-meta.js";
import { navFor, type NavItem } from "./nav.js";

type Counts = Record<"needsYou" | "runs" | "conversations" | "maps", number>;

function NavCount({ item, counts }: { item: NavItem; counts: Counts | undefined }) {
  const n = item.count ? (counts?.[item.count] ?? 0) : 0;
  if (!item.count || n <= 0) return null;
  if (item.count === "needsYou")
    return (
      <span className="ml-auto grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1.5 text-[10.5px] font-semibold text-primary-foreground tabular-nums" aria-label={`${n} need you`}>
        {n}
      </span>
    );
  return (
    <span className="ml-auto text-xs text-subtle tabular-nums" aria-label={`${n} yours`}>
      {n}
    </span>
  );
}

function SidebarNav({ me, counts }: { me: Me; counts: Counts | undefined }) {
  const items = navFor(me.member.role);
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: items.filter((i) => g.paths.includes(i.to)) })).filter((g) => g.items.length > 0);
  return (
    <nav aria-label="Main" className="flex flex-col gap-4">
      <Link to="/raise" className={cn(buttonVariants({ size: "lg" }), "w-full justify-center gap-1.5 shadow-glow")}>
        <span className="sr-only">＋ </span>
        <Plus aria-hidden="true" className="size-4" />
        Raise
      </Link>
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-px">
          <div className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-subtle uppercase">{g.label}</div>
          {g.items.map((item) => {
            const Icon = NAV_ICON[item.to];
            return (
              <Link
                key={item.to}
                to={item.to}
                activeOptions={{ exact: item.to === "/" }}
                className="group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[status=active]:bg-accent data-[status=active]:text-foreground data-[status=active]:shadow-[inset_0_0_0_1px_var(--ui-border)]"
              >
                {Icon && <Icon aria-hidden="true" className="size-4 shrink-0 opacity-70 group-hover:opacity-100 group-data-[status=active]:text-primary group-data-[status=active]:opacity-100" />}
                <span className="truncate">{item.label}</span>
                <NavCount item={item} counts={counts} />
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs text-subtle">Theme</span>
        <ThemeSwitch />
      </div>
      <div className="flex items-center gap-2.5 rounded-lg px-1.5 py-1">
        <Avatar name={me.member.displayName} url={me.member.avatarUrl} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-medium">{me.member.displayName}</div>
          <div className="text-xs text-muted-foreground capitalize">{me.member.role}</div>
        </div>
        <button type="button" onClick={onLogout} aria-label="Log out" title="Log out" className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }))}>
          <LogOut />
        </button>
      </div>
    </div>
  );
}

function Alerts({ alerts }: { alerts: Me["alerts"] }) {
  if (alerts.length === 0) return null;
  return (
    <div data-ui="" className="flex flex-col gap-2 px-6 pt-4 md:px-9">
      {alerts.map((a) => (
        <div key={a.kind} role="alert" className="flex items-center gap-2.5 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[13px] text-warning">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          <span className="text-foreground/90">{a.text}</span>{" "}
          <Link to={a.kind === "pause-all" ? "/admin/runs" : "/admin/status"} className="ml-auto font-medium text-warning underline-offset-4 hover:underline">
            {a.kind === "pause-all" ? "Runs control" : "Status"}
          </Link>
        </div>
      ))}
    </div>
  );
}

export function Shell({ me }: { me: Me }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const counts = useQuery({ queryKey: ["inbox", "count"], queryFn: () => api<Counts>("/api/me/counts"), refetchInterval: 5000 });
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  // A page change closes the mobile menu.
  useEffect(() => setOpen(false), [path]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    qc.clear();
    await navigate({ to: "/login" });
  }

  return (
    <div className="flex h-full bg-background">
      <aside
        data-ui=""
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col gap-5 overflow-y-auto border-r border-border bg-sidebar px-3 pt-4 pb-3 scrollbar-thin transition-transform md:static md:w-60 md:translate-x-0",
          open ? "translate-x-0 shadow-ui-lg" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between px-1.5">
          <Link to="/" aria-label="one-loop home" className="rounded-md">
            <Wordmark />
          </Link>
          <button type="button" className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "md:hidden")} aria-label="Close menu" onClick={() => setOpen(false)}>
            <X />
          </button>
        </div>
        <SidebarNav me={me} counts={counts.data} />
        <div className="flex-1" />
        <SidebarFooter me={me} onLogout={() => void logout()} />
      </aside>
      {open && <div data-ui="" className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[2px] md:hidden" onClick={() => setOpen(false)} />}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto scrollbar-thin">
        <div data-ui="" className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b border-border bg-background/80 px-4 backdrop-blur md:hidden">
          <button type="button" className={buttonVariants({ variant: "ghost", size: "icon-sm" })} aria-label="Open menu" onClick={() => setOpen(true)}>
            <Menu />
          </button>
          <Wordmark />
        </div>
        <Alerts alerts={me.alerts} />
        <Outlet />
      </main>
    </div>
  );
}
