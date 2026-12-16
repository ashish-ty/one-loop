import { z } from "zod";

/** Who a container, network or volume belongs to. Every launcher object is labelled with it. */
export const ownerSchema = z.object({
  kind: z.enum(["run", "service", "git", "build", "grilling", "env", "proving"]),
  id: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
});
export type Owner = z.infer<typeof ownerSchema>;

/** Only launcher-managed named volumes; never a host path. */
export const volumeName = z.string().regex(/^ol-[a-z0-9][a-z0-9_.-]{0,120}$/, "must be a one-loop volume (ol-...)");
export const networkName = z.string().regex(/^ol-[a-z0-9][a-z0-9_.-]{0,120}$/, "must be a one-loop network (ol-...)");

const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/);
const absPath = z.string().regex(/^\/[^\0]*$/).refine((p) => !p.split("/").includes(".."), "no .. segments");

export const limitsSchema = z.object({
  cpus: z.number().positive().max(256),
  memoryMb: z.number().int().min(16).max(1024 * 1024),
  pids: z.number().int().min(16).max(65536).default(1024),
  diskGb: z.number().int().min(1).max(10_000).optional(),
});

export const startContainerSchema = z.object({
  owner: ownerSchema,
  /** Logical role inside the owner, e.g. "run", "service-postgres", "git". */
  role: z.string().regex(/^[a-z0-9-]{1,40}$/),
  image: z.string().min(1).max(300).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]*$/, "must be an image reference"),
  cmd: z.array(z.string().max(100_000)).max(200).optional(),
  entrypoint: z.array(z.string().max(1000)).max(20).optional(),
  env: z.record(envName, z.string().max(100_000)).default({}),
  /** Non-root uid[:gid]. */
  user: z
    .string()
    .regex(/^[0-9]{1,10}(:[0-9]{1,10})?$/)
    .refine((u) => !u.startsWith("0:") && u !== "0", "must not be root")
    .default("1000:1000"),
  workdir: absPath.optional(),
  limits: limitsSchema,
  volumes: z.array(z.object({ name: volumeName, mountPath: absPath, readOnly: z.boolean().default(false) })).max(20).default([]),
  /** Files written to an in-memory tmpfs before the command runs (Setup secrets). */
  tmpfs: z.array(z.object({ mountPath: absPath, sizeMb: z.number().int().min(1).max(512).default(16) })).max(5).default([]),
  network: networkName.optional(),
  networkAliases: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)).max(5).default([]),
  /** Published on loopback only. */
  ports: z.array(z.object({ container: z.number().int().min(1).max(65535), host: z.number().int().min(1024).max(65535) })).max(20).default([]),
  isolation: z.enum(["runc", "gvisor"]).default("runc"),
  /**
   * Run and Grilling containers: start as root with only SETUID and SETGID, so the
   * entrypoint can drop to the runner's uid at once and start the Harness as another
   * uid that can't read the runner's gateway token (ADR 0030). Nothing else runs as root.
   */
  uidSplit: z.boolean().default(false),
  /** Lets a Run container dial the app's gateway and model proxy on the host. */
  hostGateway: z.boolean().default(false),
})
  // Unknown fields are refused, never ignored: the template decides everything else.
  .strict();
export type StartContainer = z.input<typeof startContainerSchema>;
export type StartContainerParsed = z.output<typeof startContainerSchema>;

export const containerRef = z.object({ id: z.string().regex(/^[a-f0-9]{12,64}$/) });

export const containerStateSchema = z.object({
  id: z.string(),
  owner: ownerSchema,
  role: z.string(),
  running: z.boolean(),
  exitCode: z.number().nullable(),
  oomKilled: z.boolean(),
  createdAt: z.string(),
});
export type ContainerState = z.infer<typeof containerStateSchema>;

export const removedContainerSchema = z.object({ exitCode: z.number().nullable(), oomKilled: z.boolean(), logs: z.string() });
export type RemovedContainer = z.infer<typeof removedContainerSchema>;

export const runOnceSchema = startContainerSchema.extend({ timeoutSec: z.number().int().min(1).max(24 * 3600).default(600) });
export type RunOnce = z.input<typeof runOnceSchema>;
export const runOnceResultSchema = z.object({ exitCode: z.number().nullable(), oomKilled: z.boolean(), timedOut: z.boolean(), logs: z.string() });
export type RunOnceResult = z.infer<typeof runOnceResultSchema>;

export const preflightSchema = z.object({
  ok: z.boolean(),
  hard: z.array(z.string()),
  soft: z.array(z.string()),
  facts: z.object({ dockerVersion: z.string(), cgroupVersion: z.string(), storageDriver: z.string(), diskQuota: z.boolean(), gvisor: z.boolean(), cpus: z.number(), memoryMb: z.number() }),
});
export type Preflight = z.infer<typeof preflightSchema>;

/** The host disk Docker writes to, and (when asked) each of the Instance's volumes. */
export const diskSchema = z.object({
  totalBytes: z.number(),
  usedBytes: z.number(),
  usedPct: z.number(),
  volumes: z.array(z.object({ name: z.string(), owner: ownerSchema, sizeBytes: z.number().nullable() })).nullable(),
});
export type DiskReport = z.infer<typeof diskSchema>;

export const reconcileSchema = z.object({
  /** Owners that are still live; every other labelled container is an orphan. */
  liveOwners: z.array(ownerSchema),
  /** Leave anything younger than this alone: it may belong to an owner being created right now. */
  minAgeSec: z.number().int().min(0).max(86400).default(120),
});
export type Reconcile = z.infer<typeof reconcileSchema>;

const repoDir = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/, "must be a plain directory name");
const branchName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/).refine((b) => !b.includes("..") && !b.endsWith(".lock") && !b.endsWith("/"), "not a safe branch name");

/** Host directories a local repo may never sit in: they would shadow the helper's own system or one-loop's mounts. */
const SYSTEM_DIRS = ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib64", "/opt", "/proc", "/root", "/run", "/sbin", "/sys", "/usr", "/workspace", "/tmp/git-helper-home", "/var/run", "/var/lib/docker"];

/** A local repo's absolute host path (ADR 0032): at least two plain segments, outside SYSTEM_DIRS. */
export const localRepoPathSchema = z
  .string()
  .max(1000)
  .regex(/^(\/[A-Za-z0-9 ._@+,=-]+){2,}$/, "must be an absolute path of plain directory names")
  .refine((p) => !p.split("/").some((seg) => seg === "." || seg === ".."), "no . or .. segments")
  .refine((p) => !SYSTEM_DIRS.some((d) => p === d || p.startsWith(`${d}/`)), "must not be in a system directory");

const LOCAL_PREFIX = "file://";

/** The host path a `file://` repo URL names, or null for a git host's URL. */
export function localRepoPath(url: string): string | null {
  return url.startsWith(LOCAL_PREFIX) ? url.slice(LOCAL_PREFIX.length) : null;
}

const repoUrl = z.string().superRefine((url, ctx) => {
  const local = localRepoPath(url);
  if (local !== null) {
    const r = localRepoPathSchema.safeParse(local);
    if (!r.success) ctx.addIssue({ code: "custom", message: `local repo: ${r.error.issues[0]?.message}` });
  } else if (!/^https?:\/\/\S+$/.test(url) || !URL.canParse(url)) {
    ctx.addIssue({ code: "custom", message: "must be an http(s) URL or a file:// path" });
  }
});

export const inspectLocalRepoSchema = z.object({ path: localRepoPathSchema }).strict();
export type InspectLocalRepo = z.input<typeof inspectLocalRepoSchema>;
export const inspectLocalRepoResultSchema = z.object({ ok: z.boolean(), defaultBranch: z.string().nullable(), problem: z.string().nullable() });
export type InspectLocalRepoResult = z.infer<typeof inspectLocalRepoResultSchema>;

/** One git operation in a one-shot helper container (ADR 0020). The token goes to that process only. */
/** What git accepts in an identity: a self-hosted GitLab's noreply address may end in an IP. */
const gitName = z.string().min(1).max(200).regex(/^[^\n<>]+$/, "no newlines or angle brackets");
const gitEmail = z.string().max(254).regex(/^[^\s<>@]+@[^\s<>@]+$/, "must be an email address");

export const gitOpSchema = z
  .object({
    owner: ownerSchema,
    op: z.enum(["clone", "checkout", "push", "head"]),
    volume: volumeName,
    network: networkName,
    hostGateway: z.boolean().default(false),
    repos: z
      .array(
        z.object({
          url: repoUrl,
          dir: repoDir,
          base: branchName.optional(),
          branch: branchName.optional(),
          message: z.string().max(5000).optional(),
        }),
      )
      .min(1)
      .max(20),
    identity: z.object({ authorName: gitName, authorEmail: gitEmail, committerName: gitName, committerEmail: gitEmail }).optional(),
    credential: z.object({ username: z.string().min(1).max(100).regex(/^\S+$/), token: z.string().min(1).max(4096).regex(/^\S+$/) }),
    timeoutSec: z.number().int().min(10).max(3600).default(600),
  })
  .strict();
export type GitOp = z.input<typeof gitOpSchema>;
export type GitOpParsed = z.output<typeof gitOpSchema>;
export const gitOpResultSchema = z.object({ ok: z.boolean(), exitCode: z.number().nullable(), timedOut: z.boolean(), logs: z.string() });
export type GitOpResult = z.infer<typeof gitOpResultSchema>;

/** Snapshot images are the only images the launcher creates or removes. */
export const snapshotTag = z.string().regex(/^one-loop-snapshot\/[a-z0-9-]{1,64}:[a-z0-9-]{1,64}$/, "must be a one-loop-snapshot/<workspace>:<snapshot> tag");

export const execSchema = z
  .object({
    id: containerRef.shape.id,
    cmd: z.array(z.string().max(200_000)).min(1).max(50),
    /** Exec-only environment: never stored in the container's config, so never committed. */
    env: z.record(envName, z.string().max(100_000)).default({}),
    user: startContainerSchema.shape.user,
    workdir: absPath.optional(),
    timeoutSec: z.number().int().min(1).max(24 * 3600).default(600),
  })
  .strict();
export type Exec = z.input<typeof execSchema>;
export const execResultSchema = z.object({ exitCode: z.number().nullable(), timedOut: z.boolean(), output: z.string() });
export type ExecResult = z.infer<typeof execResultSchema>;

export const commitSchema = z
  .object({
    id: containerRef.shape.id,
    tag: snapshotTag,
    workdir: absPath.default("/workspace"),
    labels: z.record(z.string().regex(/^[a-z0-9.-]{1,64}$/), z.string().max(200)).default({}),
  })
  .strict();
export type Commit = z.input<typeof commitSchema>;

export const LAUNCHER_PROTOCOL_VERSION = 1;

/**
 * An Environment's Compose project (ADR 0011). The compose file comes from a source volume the
 * git helper filled from the Admin-pinned ref; Environment secrets travel only in `env` here.
 */
export const composeSchema = z
  .object({
    owner: ownerSchema,
    project: z.string().regex(/^ol-env-[a-z0-9][a-z0-9-]{0,80}$/, "must be an Environment project (ol-env-...)"),
    volume: volumeName,
    /** Relative to the source volume's root. */
    composeFile: z.string().regex(/^[A-Za-z0-9._/-]{1,300}$/).refine((p) => !p.split("/").includes(".."), "no .. in the compose path"),
    network: networkName,
    env: z.record(envName, z.string().max(100_000)).default({}),
    /** The leased host ports the project may publish, on 127.0.0.1 only. */
    ports: z.array(z.number().int().min(1024).max(65535)).max(20).default([]),
    timeoutSec: z.number().int().min(10).max(3600).default(900),
  })
  .strict();
export type ComposeUp = z.input<typeof composeSchema>;
export type ComposeParsed = z.output<typeof composeSchema>;
export const composeDownSchema = composeSchema.pick({ owner: true, project: true, volume: true }).strict();
export const composeResultSchema = z.object({ ok: z.boolean(), problems: z.array(z.string()), logs: z.string() });
export type ComposeResult = z.infer<typeof composeResultSchema>;
