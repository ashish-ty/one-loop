import type { FastifyInstance } from "fastify";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { typed } from "../http.js";
import { homeView, navCounts } from "./service.js";

export async function homeRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  r.get("/api/home", { config: { access: "member" } }, async (req) => homeView(deps, member(req)));
  r.get("/api/me/counts", { config: { access: "member" } }, async (req) => navCounts(deps, member(req)));
}
