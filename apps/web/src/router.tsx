import { useQuery } from "@tanstack/react-query";
import { Navigate, Outlet, createRootRoute, createRoute, createRouter, useParams, useSearch } from "@tanstack/react-router";
import { api, ApiError, setCsrfToken, type Me } from "./api.js";
import { AdminLayout } from "./pages/admin/AdminLayout.js";
import { Audit } from "./pages/admin/Audit.js";
import { Capacity } from "./pages/admin/Capacity.js";
import { EnvironmentPage } from "./pages/environments/EnvironmentPage.js";
import { EnvironmentsList } from "./pages/environments/EnvironmentsList.js";
import { HomePage } from "./pages/home/HomePage.js";
import { Retention } from "./pages/admin/Retention.js";
import { Status } from "./pages/admin/Status.js";
import { MapPage } from "./pages/maps/MapPage.js";
import { MapsList } from "./pages/maps/MapsList.js";
import { LoopBuilder } from "./pages/loops/builder/LoopBuilder.js";
import { ConversationPage } from "./pages/conversations/ConversationPage.js";
import { ConversationsList } from "./pages/conversations/ConversationsList.js";
import { RunsControl } from "./pages/admin/RunsControl.js";
import { Harnesses } from "./pages/admin/Harnesses.js";
import { Members } from "./pages/admin/Members.js";
import { Repositories } from "./pages/admin/Repositories.js";
import { Login } from "./pages/Login.js";
import { Shell } from "./shell/Shell.js";
import { InboxPage } from "./pages/inbox/InboxPage.js";
import { LoopPage } from "./pages/loops/LoopPage.js";
import { RaiseStart, RaiseWizard } from "./pages/raise/RaiseWizard.js";
import { RunPage } from "./pages/runs/RunPage.js";
import { RunsList } from "./pages/runs/RunsList.js";
import { LoopsList } from "./pages/loops/LoopsList.js";
import { WorkspacePage } from "./pages/workspaces/WorkspacePage.js";
import { WorkspacesList } from "./pages/workspaces/WorkspacesList.js";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const me = await api<Me>("/api/me");
      setCsrfToken(me.csrfToken);
      return me;
    },
    retry: false,
    staleTime: 60_000,
  });
}

function Authed() {
  const me = useMe();
  if (me.isPending) return <div className="screen muted">Loading…</div>;
  if (me.error) {
    if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/login" />;
    return <div className="screen c-warn">Couldn't reach one-loop: {me.error.message}</div>;
  }
  return <Shell me={me.data} />;
}

const rootRoute = createRootRoute({ component: () => <Outlet /> });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: Login });
export const appRoute = createRoute({ getParentRoute: () => rootRoute, id: "app", component: Authed });


const adminRoute = createRoute({ getParentRoute: () => appRoute, path: "/admin", component: AdminLayout });
const adminPage = <P extends string>(path: P, component: () => React.ReactNode) => createRoute({ getParentRoute: () => adminRoute, path, component });
const adminSoon = <P extends string>(path: P) => adminPage(path, () => <div className="empty muted">Nothing here yet.</div>);

function RunRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <RunPage key={id} id={id} />;
}

function LoopRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <LoopPage key={id} id={id} />;
}

/** From the wizard's Edit in builder, the builder works on that Conversation's draft. */
function NewLoopRoute() {
  const search = useSearch({ strict: false }) as { conversation?: string };
  return <LoopBuilder key={search.conversation ?? "new"} id={null} conversationId={search.conversation ?? null} />;
}

function EnvironmentRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <EnvironmentPage key={id} id={id} />;
}

function MapRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <MapPage key={id} id={id} />;
}

function LoopBuilderRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <LoopBuilder key={id} id={id} />;
}

function RaiseRoute() {
  const search = useSearch({ strict: false }) as { loop?: string };
  return <RaiseStart key={search.loop ?? "free"} pinnedLoopId={search.loop} />;
}

function RaiseWizardRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <RaiseWizard key={id} id={id} />;
}

function ConversationRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <ConversationPage key={id} id={id} />;
}

function WorkspaceRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <WorkspacePage key={id} id={id} />;
}

const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([
    createRoute({ getParentRoute: () => appRoute, path: "/", component: HomePage }),
    createRoute({ getParentRoute: () => appRoute, path: "/raise", component: RaiseRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/raise/$id", component: RaiseWizardRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/runs/$id", component: RunRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/inbox", component: InboxPage }),
    createRoute({ getParentRoute: () => appRoute, path: "/runs", component: RunsList }),
    createRoute({ getParentRoute: () => appRoute, path: "/conversations", component: ConversationsList }),
    createRoute({ getParentRoute: () => appRoute, path: "/conversations/$id", component: ConversationRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/maps", component: MapsList }),
    createRoute({ getParentRoute: () => appRoute, path: "/maps/$id", component: MapRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/loops", component: LoopsList }),
    createRoute({ getParentRoute: () => appRoute, path: "/loops/new", component: NewLoopRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/loops/$id", component: LoopRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/loops/$id/edit", component: LoopBuilderRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/environments", component: EnvironmentsList }),
    createRoute({ getParentRoute: () => appRoute, path: "/environments/new", component: () => <EnvironmentPage id={null} /> }),
    createRoute({ getParentRoute: () => appRoute, path: "/environments/$id", component: EnvironmentRoute }),
    createRoute({ getParentRoute: () => appRoute, path: "/workspaces", component: WorkspacesList }),
    createRoute({ getParentRoute: () => appRoute, path: "/workspaces/new", component: () => <WorkspacePage id={null} /> }),
    createRoute({ getParentRoute: () => appRoute, path: "/workspaces/$id", component: WorkspaceRoute }),
    adminRoute.addChildren([
      adminPage("/", () => <Navigate to="/admin/members" />),
      adminPage("/members", Members),
      adminPage("/audit", Audit),
      adminPage("/repositories", Repositories),
      adminPage("/harnesses", Harnesses),
      adminPage("/capacity", Capacity),
      adminPage("/runs", RunsControl),
      adminPage("/retention", Retention),
      adminPage("/status", Status),
      adminSoon("/starter-loops"),
    ]),
  ]),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
