import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const hostname = z.string().min(3).regex(/^[a-z0-9.-]+$/i, "must be a bare hostname");

const installConfigSchema = z
  .object({
    appDomain: hostname,
    previewDomain: hostname,
    tls: z
      .discriminatedUnion("mode", [
        z.object({ mode: z.literal("acme"), email: z.string().email().optional() }),
        z.object({ mode: z.literal("files"), certFile: z.string().min(1), keyFile: z.string().min(1) }),
        z.object({ mode: z.literal("internal") }),
        z.object({ mode: z.literal("off") }),
      ])
      .default({ mode: "acme" }),
    listen: z.object({ host: z.string().default("127.0.0.1"), port: z.number().int().min(1).max(65535).default(8080) }).default({}),
    publicUrl: z.string().url().optional(),
    databaseUrl: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// URL"),
    masterKeyFile: z.string().min(1),
    dataDir: z.string().min(1).default("/var/lib/one-loop"),
    backupDir: z.string().min(1).default("/var/backups/one-loop"),
    /** The Postgres client tools backups shell out to; they must match the server's major version. */
    pgDump: z.string().min(1).default("pg_dump"),
    pgRestore: z.string().min(1).default("pg_restore"),
    webRoot: z.string().min(1).default("/opt/one-loop/web"),
    launcherSocket: z.string().min(1).default("/var/run/one-loop/launcher.sock"),
    gatewayHost: z.string().min(1).default("host.docker.internal"),
    /** The release's run-base image: every Snapshot builds on it, and the git helper runs it. */
    runBaseImage: z.string().min(1).default("ghcr.io/ashish-ty/one-loop/run-base:dev"),
    instanceId: z.string().regex(/^[a-z0-9-]{1,32}$/).default("one-loop"),
    firstAdmin: z.object({ host: z.enum(["github", "gitlab"]), username: z.string().min(1) }),
    portPool: z
      .object({ from: z.number().int().min(1024).max(65535), to: z.number().int().min(1024).max(65535) })
      .refine((p) => p.from < p.to, "from must be below to"),
    github: z
      .object({
        appId: z.string().min(1),
        appSlug: z.string().min(1),
        clientId: z.string().min(1),
        clientSecretFile: z.string().min(1),
        privateKeyFile: z.string().min(1),
        apiUrl: z.string().url().default("https://api.github.com"),
        webUrl: z.string().url().default("https://github.com"),
      })
      .optional(),
    gitlab: z
      .object({
        baseUrl: z.string().url().default("https://gitlab.com"),
        clientId: z.string().min(1),
        clientSecretFile: z.string().min(1),
      })
      .optional(),
    /** Requests per minute per proxy token. */
    proxyRatePerMinute: z.number().int().min(1).max(100_000).default(600),
    testMode: z.boolean().default(false),
  })
  .superRefine((c, ctx) => {
    if (!c.github && !c.gitlab) {
      ctx.addIssue({ code: "custom", path: ["github"], message: "configure github, gitlab, or both" });
    }
    if (!c[c.firstAdmin.host]) {
      ctx.addIssue({ code: "custom", path: ["firstAdmin", "host"], message: `${c.firstAdmin.host} is not configured` });
    }
    if (sharesParent(c.appDomain, c.previewDomain)) {
      ctx.addIssue({
        code: "custom",
        path: ["previewDomain"],
        message: "must be on a different parent domain from appDomain (ADR 0018)",
      });
    }
  });

export type InstallConfig = z.infer<typeof installConfigSchema>;

export type ParseResult = { ok: true; config: InstallConfig } | { ok: false; errors: string[] };

function parentOf(host: string): string {
  return host.split(".").slice(-2).join(".");
}

function sharesParent(a: string, b: string): boolean {
  return parentOf(a) === parentOf(b);
}

export function parseInstallConfig(raw: unknown): ParseResult {
  const result = installConfigSchema.safeParse(raw);
  if (result.success) return { ok: true, config: result.data };
  const errors = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  return { ok: false, errors };
}

/** Environment overrides for container overlays; the file stays the source of truth. */
export function applyEnvOverrides(raw: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  let next = { ...(raw as Record<string, unknown>) };
  if (env.ONE_LOOP_LISTEN_HOST) {
    const listen = (next.listen as Record<string, unknown> | undefined) ?? {};
    next = { ...next, listen: { ...listen, host: env.ONE_LOOP_LISTEN_HOST } };
  }
  if (env.ONE_LOOP_DATABASE_HOST && typeof next.databaseUrl === "string") {
    const url = new URL(next.databaseUrl);
    url.hostname = env.ONE_LOOP_DATABASE_HOST;
    next = { ...next, databaseUrl: url.toString() };
  }
  return next;
}

/** Reads and validates the install config, throwing one error that lists every problem. */
export function loadInstallConfig(path: string): InstallConfig {
  const result = parseInstallConfig(applyEnvOverrides(parseYaml(readFileSync(path, "utf8")), process.env));
  if (!result.ok) {
    throw new Error(`Install config ${path} is invalid:\n  - ${result.errors.join("\n  - ")}`);
  }
  return result.config;
}
