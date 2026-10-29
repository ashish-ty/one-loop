import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Creates a bare repo with one commit on `defaultBranch`. */
export function initBareRepo(root: string, fullPath: string, defaultBranch: string): string {
  const bare = join(root, `${fullPath}.git`);
  mkdirSync(dirname(bare), { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "fake-seed-"));
  git(work, "init", "-q", "-b", defaultBranch);
  writeFileSync(join(work, "README.md"), `# ${fullPath}\n`);
  git(work, "add", ".");
  git(work, "-c", "user.name=seed", "-c", "user.email=seed@example.com", "commit", "-qm", "init");
  git(dirname(bare), "clone", "-q", "--bare", work, bare);
  git(bare, "config", "http.receivepack", "true");
  rmSync(work, { recursive: true, force: true });
  return bare;
}

/** Commits files to a branch of a bare repo (made from the default branch if it's new). */
export function commitFiles(bare: string, branch: string, files: Record<string, string>): void {
  const work = mkdtempSync(join(tmpdir(), "fake-commit-"));
  try {
    git(work, "clone", "-q", bare, ".");
    const exists = git(work, "ls-remote", "--heads", "origin", branch).trim() !== "";
    git(work, "checkout", "-q", ...(exists ? [branch] : ["-b", branch]));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), content);
    }
    git(work, "add", ".");
    git(work, "-c", "user.name=seed", "-c", "user.email=seed@example.com", "commit", "-qm", `add ${Object.keys(files).join(", ")}`);
    git(work, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function listBranches(bare: string): string[] {
  return git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter(Boolean);
}

/** Serves git smart HTTP through `git http-backend` as a CGI. */
export function serveGit(projectRoot: string, pathInfo: string, req: IncomingMessage, res: ServerResponse, user: string): void {
  const url = new URL(req.url ?? "/", "http://x");
  const child = spawn("git", ["http-backend"], {
    env: {
      ...process.env,
      GIT_PROJECT_ROOT: projectRoot,
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: pathInfo,
      QUERY_STRING: url.search.slice(1),
      REQUEST_METHOD: req.method ?? "GET",
      CONTENT_TYPE: req.headers["content-type"] ?? "",
      REMOTE_USER: user,
      REMOTE_ADDR: "127.0.0.1",
      HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "",
      GIT_HTTP_MAX_REQUEST_BUFFER: "100M",
    },
  });
  req.pipe(child.stdin);
  let headerDone = false;
  let buf = Buffer.alloc(0);
  child.stdout.on("data", (chunk: Buffer) => {
    if (headerDone) {
      res.write(chunk);
      return;
    }
    buf = Buffer.concat([buf, chunk]);
    const sep = buf.indexOf("\r\n\r\n");
    if (sep < 0) return;
    headerDone = true;
    const headerText = buf.subarray(0, sep).toString("utf8");
    let status = 200;
    for (const line of headerText.split("\r\n")) {
      const i = line.indexOf(":");
      const name = line.slice(0, i).trim();
      const value = line.slice(i + 1).trim();
      if (name.toLowerCase() === "status") status = Number.parseInt(value, 10);
      else res.setHeader(name, value);
    }
    res.writeHead(status);
    res.write(buf.subarray(sep + 4));
  });
  child.on("close", () => res.end());
  child.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}
