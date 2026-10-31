import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PG_TOOLS_IMAGE = "postgres:16-alpine";

/**
 * A pg_dump or pg_restore that runs in the server's own image: the host may have neither, or the
 * wrong major version. A loopback URL is pointed at the Docker host.
 */
export function pgToolShim(tool: "pg_dump" | "pg_restore", dir: string): string {
  const path = join(dir, tool);
  writeFileSync(
    path,
    `#!/bin/sh
args=""
for a in "$@"; do a=$(printf '%s' "$a" | sed -e 's#@localhost:#@host.docker.internal:#' -e 's#@127.0.0.1:#@host.docker.internal:#'); args="$args '$a'"; done
eval exec docker run --rm -i --add-host=host.docker.internal:host-gateway ${PG_TOOLS_IMAGE} ${tool} $args
`,
  );
  chmodSync(path, 0o755);
  return path;
}
