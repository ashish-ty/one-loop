import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Docker from "dockerode";

/** The host engine: DOCKER_HOST if set, else the standard socket, else Docker Desktop's user socket. */
export function connectDocker(): Docker {
  if (process.env.DOCKER_HOST) return new Docker();
  const candidates = ["/var/run/docker.sock", join(homedir(), ".docker/run/docker.sock")];
  const socketPath = candidates.find((p) => existsSync(p)) ?? candidates[0]!;
  return new Docker({ socketPath });
}
