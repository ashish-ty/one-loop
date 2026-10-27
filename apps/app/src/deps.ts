import type pg from "pg";
import { createDb } from "@one-loop/db";
import type { GitHost, GitProvider } from "@one-loop/git-providers";
import { LauncherClient } from "@one-loop/protocol";
import type { InstallConfig } from "./config.js";
import type { AppDeps } from "./context.js";
import type { Cipher } from "./crypto.js";
import { DomainEvents } from "./events.js";
import { MemberCredentials } from "./members/credentials.js";
import { RepoCredentials } from "./repositories/credentials.js";
import { SecretsStore } from "./secrets/store.js";

/** Wires the services every API route shares. One place, for main.ts and the test harness alike. */
export function createDeps(config: InstallConfig, pool: pg.Pool, cipher: Cipher, providers: Partial<Record<GitHost, GitProvider>>): AppDeps {
  const db = createDb(pool);
  const secrets = new SecretsStore(db, cipher);
  return {
    config,
    pool,
    db,
    cipher,
    providers,
    events: new DomainEvents(),
    secrets,
    memberCredentials: new MemberCredentials(db, cipher, providers),
    repoCredentials: new RepoCredentials(db, secrets, providers.gitlab),
    launcher: new LauncherClient(config.launcherSocket),
  };
}
