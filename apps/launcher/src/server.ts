import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { z, ZodError } from "zod";
import {
  commitSchema,
  composeDownSchema,
  composeSchema,
  containerRef,
  execSchema,
  gitOpSchema,
  inspectLocalRepoSchema,
  snapshotTag,
  networkName,
  ownerSchema,
  reconcileSchema,
  runOnceSchema,
  startContainerSchema,
  volumeName,
  type Preflight,
} from "@one-loop/protocol";
import { NotFoundError, type Launcher } from "./launcher.js";

const MAX_BODY = 1024 * 1024;

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) reject(new Error("body too large"));
      else chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new ZodError([{ code: "custom", path: [], message: "invalid JSON" }]));
      }
    });
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body ?? {}));
}

type Verb = (body: unknown) => Promise<unknown>;

/** The launcher's only interface: fixed typed verbs on a unix socket. No raw Docker specs, no TCP. */
export function createLauncherServer(launcher: Launcher, preflight: () => Promise<Preflight>): Server {
  const withId = containerRef.extend({ timeoutSec: z.number().int().min(0).max(300).optional() }).strict();
  const net = z.object({ name: networkName, owner: ownerSchema }).strict();
  const netConn = z.object({ name: networkName, id: containerRef.shape.id, aliases: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)).max(5).default([]) }).strict();
  const vol = z.object({ name: volumeName, owner: ownerSchema }).strict();

  const verbs: Record<string, Verb> = {
    "POST /v1/containers/start": (b) => launcher.start(startContainerSchema.parse(b)),
    "POST /v1/containers/run-once": (b) => launcher.runOnce(runOnceSchema.parse(b)),
    "POST /v1/containers/stop": async (b) => {
      const { id, timeoutSec } = withId.parse(b);
      await launcher.stop(id, timeoutSec);
      return {};
    },
    "POST /v1/containers/remove": (b) => launcher.remove(withId.parse(b).id),
    "POST /v1/containers/inspect": (b) => launcher.inspect(withId.parse(b).id),
    "POST /v1/containers/logs": (b) => launcher.logs(withId.parse(b).id).then((logs) => ({ logs })),
    "POST /v1/containers/list": (b) => launcher.list(z.object({ owner: ownerSchema.optional() }).strict().parse(b).owner),
    "POST /v1/networks/ensure": async (b) => {
      const { name, owner } = net.parse(b);
      await launcher.ensureNetwork(name, owner);
      return {};
    },
    "POST /v1/networks/remove": async (b) => {
      await launcher.removeNetwork(z.object({ name: networkName }).strict().parse(b).name);
      return {};
    },
    "POST /v1/networks/connect": async (b) => {
      const { name, id, aliases } = netConn.parse(b);
      await launcher.connectNetwork(name, id, aliases);
      return {};
    },
    "POST /v1/networks/disconnect": async (b) => {
      const { name, id } = netConn.parse(b);
      await launcher.disconnectNetwork(name, id);
      return {};
    },
    "POST /v1/volumes/ensure": async (b) => {
      const { name, owner } = vol.parse(b);
      await launcher.ensureVolume(name, owner);
      return {};
    },
    "POST /v1/volumes/remove": async (b) => {
      await launcher.removeVolume(z.object({ name: volumeName }).strict().parse(b).name);
      return {};
    },
    "POST /v1/volumes/list": (b) => launcher.listVolumes(z.object({ owner: ownerSchema.optional() }).strict().parse(b).owner),
    "POST /v1/reconcile": (b) => {
      const { liveOwners, minAgeSec } = reconcileSchema.parse(b);
      return launcher.reconcile(liveOwners, minAgeSec);
    },
    "POST /v1/git": (b) => launcher.git(gitOpSchema.parse(b)),
    "POST /v1/git/inspect-local": (b) => launcher.inspectLocalRepo(inspectLocalRepoSchema.parse(b).path),
    "POST /v1/compose/up": (b) => launcher.composeUp(composeSchema.parse(b)),
    "POST /v1/compose/down": (b) => launcher.composeDown(composeDownSchema.parse(b)),
    "POST /v1/containers/exec": (b) => launcher.exec(execSchema.parse(b)),
    "POST /v1/images/commit": (b) => launcher.commit(commitSchema.parse(b)),
    "POST /v1/images/remove": async (b) => {
      await launcher.removeImage(z.object({ tag: snapshotTag }).strict().parse(b).tag);
      return {};
    },
    "POST /v1/images/exists": async (b) => ({ exists: await launcher.imageExists(z.object({ tag: snapshotTag }).strict().parse(b).tag) }),
    "GET /v1/preflight": () => preflight(),
    "POST /v1/disk": (b) => launcher.disk(z.object({ volumes: z.boolean().default(false) }).strict().parse(b ?? {}).volumes),
    "GET /v1/health": async () => ({ ok: true }),
  };

  return createServer((req, res) => {
    const verb = verbs[`${req.method} ${req.url}`];
    if (!verb) return send(res, 404, { error: "unknown_verb" });
    void (async () => {
      try {
        const body = req.method === "POST" ? await readJson(req) : {};
        send(res, 200, await verb(body));
      } catch (error) {
        if (error instanceof ZodError) return send(res, 400, { error: "invalid", issues: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
        if (error instanceof NotFoundError) return send(res, 404, { error: "not_found", message: error.message });
        send(res, 500, { error: "docker", message: (error as Error).message });
      }
    })();
  });
}
