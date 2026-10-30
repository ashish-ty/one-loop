import { execFileSync } from "node:child_process";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leasePorts, releasePorts } from "../src/runs/ports.js";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

// A dev server like Vite's: an HTML page with root-relative assets, a cookie echo, and an echoing WebSocket (HMR).
const server = `
const http = require("http");
const s = http.createServer((req, res) => {
  if (req.url === "/assets/app.js") return res.end("console.log('hmr')");
  if (req.url === "/cookies") return res.end(req.headers.cookie || "");
  res.setHeader("content-type", "text/html");
  res.end('<script type="module" src="/assets/app.js"></script>');
});
s.on("upgrade", (req, sock) => {
  sock.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n");
  sock.pipe(sock);
});
s.listen(5173, "0.0.0.0");
`;
const startServer = `echo ${Buffer.from(server).toString("base64")} | base64 -d > /tmp/srv.js && (setsid node /tmp/srv.js >/tmp/srv.log 2>&1 &)`;
const waitFor = (file: string) => `while [ ! -f /tmp/${file} ]; do sleep 0.3; done`;

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true", ports: [{ name: "web", port: 5173 }] });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function get(host: string, path: string, cookie?: string): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: w.h.deps.config.listen.port, path, headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** Follows the login hand-off the way a browser would: app session → token → Preview cookie. */
async function previewCookie(host: string): Promise<string> {
  const handoff = await w.h.app.inject({ method: "GET", url: `/api/previews/handoff?host=${host}&next=/`, ...as(w.owner) });
  expect(handoff.statusCode, handoff.body).toBe(302);
  const loc = new URL(handoff.headers.location as string);
  expect(loc.hostname).toBe(host);
  const auth = await get(host, loc.pathname + loc.search);
  expect(auth.status).toBe(302);
  const set = String(auth.headers["set-cookie"]);
  expect(set).toContain("HttpOnly");
  return set.split(";")[0]!;
}

async function runContainer(runId: string): Promise<string> {
  await expect.poll(async () => (await w.h.deps.launcher.list({ kind: "run", id: runId })).length, { timeout: 60_000 }).toBe(1);
  return (await w.h.deps.launcher.list({ kind: "run", id: runId }))[0]!.id;
}

describe("Port leases", () => {
  it("never hand two owners the same port, even when leased at once", async () => {
    const owners = Array.from({ length: 12 }, (_, i) => ({ kind: "test", id: `race-${i}` }));
    const leases = await Promise.all(owners.map((o) => leasePorts(w.h.deps, o, [{ name: "web", port: 3000 }, { name: "api", port: 4000 }])));
    const ports = leases.flat().map((l) => l.hostPort);
    expect(new Set(ports).size).toBe(24);
    for (const o of owners) await releasePorts(w.h.deps, o);
  });

  it("skip a pool port something else on the host already listens on", async () => {
    const probe = { kind: "test", id: "probe" };
    const [first] = await leasePorts(w.h.deps, probe, [{ name: "web", port: 3000 }]);
    await releasePorts(w.h.deps, probe);
    const squatter = createServer();
    await new Promise<void>((r) => squatter.listen(first!.hostPort, "127.0.0.1", () => r()));
    try {
      const [next] = await leasePorts(w.h.deps, probe, [{ name: "web", port: 3000 }]);
      expect(next!.hostPort).not.toBe(first!.hostPort);
      await releasePorts(w.h.deps, probe);
    } finally {
      await new Promise((r) => squatter.close(r));
    }
  });
});

describe("Previews", () => {
  let runId: string;
  let host: string;
  let cookie: string;

  it("serve a Run's dev server on its own host, behind the Member's login", async () => {
    const loopId = await w.createLoop("Serve", {
      steps: [
        {
          id: "serve",
          prompt: fakeScript([{ run: startServer }, { run: waitFor("go-1") }, { call: { tool: "ask_member", args: { question: "Pause?" } } }, { setNext: [{ run: startServer }, { run: waitFor("go-2") }, { say: "done" }] }]),
          proof: [{ command: "true" }],
        },
      ],
    });
    runId = await w.raise(loopId, "Serve the app");
    const running = await w.waitFor(runId, ["running", "failed"]);
    expect(running.run.state, running.run.errorMessage ?? "").toBe("running");
    const previews = running.previews as Array<{ name: string; url: string }>;
    expect(previews.map((p) => p.name)).toEqual(["web"]);
    host = new URL(previews[0]!.url).hostname;
    expect(host).toBe(`${running.run.shortId}-web.preview.oneloop.example`);

    // Without a Preview session: off to the app to log in.
    const anon = await get(host, "/");
    expect(anon.status).toBe(302);
    expect(anon.headers.location).toContain("/api/previews/handoff?host=");

    cookie = await previewCookie(host);
    await expect.poll(async () => (await get(host, "/", cookie)).status, { timeout: 60_000 }).toBe(200);
    const page = await get(host, "/", cookie);
    expect(page.body).toContain('src="/assets/app.js"');
    expect((await get(host, "/assets/app.js", cookie)).body).toContain("hmr");
  });

  it("never pass one-loop's cookies to code in the Preview", async () => {
    const echoed = await get(host, "/cookies", `${cookie}; ol_session=app-session; theme=dark`);
    expect(echoed.body).toBe("theme=dark");
  });

  it("carry WebSockets for hot reload, and refuse them without a session", async () => {
    const ws = (withCookie: boolean) =>
      new Promise<string>((resolve, reject) => {
        const sock = connect(w.h.deps.config.listen.port, "127.0.0.1", () => {
          sock.write(`GET /hmr HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${withCookie ? `Cookie: ${cookie}\r\n` : ""}\r\n`);
        });
        let got = "";
        sock.on("data", (c: Buffer) => {
          got += c.toString();
          if (got.includes("101 Switching Protocols") && !got.includes("ping-1")) sock.write("ping-1");
          if (got.includes("ping-1") || got.includes("403")) {
            sock.destroy();
            resolve(got);
          }
        });
        sock.on("error", reject);
        sock.on("close", () => resolve(got));
      });
    expect(await ws(true)).toContain("ping-1");
    expect(await ws(false)).toContain("403 Forbidden");
  });

  it("let go of the port on pause and get one again on resume", async () => {
    execFileSync("docker", ["exec", await runContainer(runId), "touch", "/tmp/go-1"]);
    const paused = await w.waitFor(runId, ["paused", "failed"]);
    expect(paused.run.state, paused.run.errorMessage ?? "").toBe("paused");
    expect(paused.previews).toEqual([]);
    await expect.poll(async () => (await w.h.pool.query("select 1 from port_leases where owner_id = $1", [runId])).rowCount, { timeout: 30_000 }).toBe(0);
    expect((await get(host, "/", cookie)).status).toBe(503);

    await w.h.app.inject({ method: "POST", url: `/api/inbox/${paused.openItem!.id}/answer`, ...as(w.owner), payload: { text: "go on" } });
    await w.waitFor(runId, ["running"]);
    await expect.poll(async () => (await get(host, "/", cookie)).status, { timeout: 60_000 }).toBe(200);
    expect((await w.h.pool.query("select 1 from port_leases where owner_id = $1", [runId])).rowCount).toBe(1);
    execFileSync("docker", ["exec", await runContainer(runId), "touch", "/tmp/go-2"]);
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    await expect.poll(async () => (await w.h.pool.query("select 1 from port_leases where owner_id = $1", [runId])).rowCount, { timeout: 30_000 }).toBe(0);
  });
});
