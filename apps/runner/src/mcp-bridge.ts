#!/usr/bin/env node
/**
 * Stdio ↔ HTTP bridge to the runner's MCP server, for Harnesses that only start MCP
 * servers as local processes (opencode in ACP mode). One JSON-RPC message per line.
 */
import { createInterface } from "node:readline";

const url = process.argv[2];
if (!url) {
  console.error("usage: mcp-bridge <url>");
  process.exit(2);
}

// Tell the Harness when the turn's tools change, so it lists them again.
let seen: number | null = null;
setInterval(() => {
  fetch(`${url}/version`)
    .then((r) => r.json() as Promise<{ version: number }>)
    .then(({ version }) => {
      if (seen !== null && version !== seen) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n`);
      seen = version;
    })
    .catch(() => undefined);
}, 150).unref();

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  void (async () => {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: line });
      const text = await res.text();
      if (text.trim()) process.stdout.write(`${text.trim()}\n`);
    } catch (error) {
      const id = (JSON.parse(line) as { id?: unknown }).id;
      if (id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: (error as Error).message } })}\n`);
    }
  })();
});
