import { GitProviderError, type GitHost } from "./types.js";

export interface RequestOpts {
  method?: string;
  token?: string;
  body?: unknown;
  form?: Record<string, string>;
  scheme?: "Bearer" | "token";
}

/** JSON over fetch, mapping non-2xx responses to GitProviderError without echoing tokens. */
export async function request<T>(host: GitHost, url: string, opts: RequestOpts = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json", "user-agent": "one-loop" };
  if (opts.token) headers.authorization = `${opts.scheme ?? "Bearer"} ${opts.token}`;
  let body: string | undefined;
  if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(opts.form).toString();
  } else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? "GET", headers, body });
  } catch (error) {
    throw new GitProviderError(`${host} unreachable: ${(error as Error).message}`, 0, host);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!res.ok) {
    let message = text.slice(0, 200);
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: string };
      message = parsed.message ?? parsed.error ?? message;
    } catch {
      // keep the raw text
    }
    throw new GitProviderError(`${host} ${opts.method ?? "GET"} ${new URL(url).pathname} failed: ${res.status} ${message}`, res.status, host);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Splits `<prefix>/<owner path>/<marker>/<n>` issue URLs from a known host. */
export function parseIssueUrl(host: GitHost, issueUrl: string, webBase: string, marker: string): { fullPath: string; number: number } {
  const base = webBase.replace(/\/$/, "");
  if (!issueUrl.startsWith(`${base}/`)) throw new GitProviderError(`not a ${host} issue URL: ${issueUrl}`, 400, host);
  const rest = issueUrl.slice(base.length + 1).split(/[?#]/)[0] ?? "";
  const idx = rest.lastIndexOf(`/${marker}/`);
  const number = Number(rest.slice(idx + marker.length + 2));
  if (idx <= 0 || !Number.isInteger(number) || number <= 0) throw new GitProviderError(`not a ${host} issue URL: ${issueUrl}`, 400, host);
  return { fullPath: rest.slice(0, idx), number };
}
