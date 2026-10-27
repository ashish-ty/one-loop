import type pg from "pg";
import type { Db } from "@one-loop/db";
import type { GitHost, GitProvider } from "@one-loop/git-providers";
import type { InstallConfig } from "./config.js";
import type { Cipher } from "./crypto.js";
import type { DomainEvents } from "./events.js";
import type { SecretsStore } from "./secrets/store.js";

/** Everything the API needs, built once in main.ts (or a test harness). */
export interface AppDeps {
  config: InstallConfig;
  pool: pg.Pool;
  db: Db;
  cipher: Cipher;
  providers: Partial<Record<GitHost, GitProvider>>;
  events: DomainEvents;
  secrets: SecretsStore;
}

export function publicUrl(config: InstallConfig): string {
  return (config.publicUrl ?? `https://${config.appDomain}`).replace(/\/$/, "");
}
