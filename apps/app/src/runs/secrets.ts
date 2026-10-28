import { eq, schema, type Db } from "@one-loop/db";
import type { Owner } from "@one-loop/protocol";
import type { SecretsStore } from "../secrets/store.js";

const CACHE_MS = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A Run's view of its Workspace's secrets. Run secrets go to the runner as env for
 * Harness commands; every Setup and Run secret is scrubbed from what the Run writes.
 */
export class RunSecrets {
  private cache = new Map<string, { at: number; values: string[] }>();

  constructor(
    private readonly db: Db,
    private readonly secrets: SecretsStore,
  ) {}

  private async workspaceOf(runId: string): Promise<string | null> {
    if (!UUID.test(runId)) return null;
    const [run] = await this.db.select({ workspaceId: schema.runs.workspaceId }).from(schema.runs).where(eq(schema.runs.id, runId));
    return run?.workspaceId ?? null;
  }

  /** A Grilling Conversation's chosen Workspace, whose Run secrets it gets (never Setup secrets). */
  private async conversationWorkspace(conversationId: string): Promise<string | null> {
    if (!UUID.test(conversationId)) return null;
    const [c] = await this.db.select({ workspaceId: schema.conversations.workspaceId }).from(schema.conversations).where(eq(schema.conversations.id, conversationId));
    return c?.workspaceId ?? null;
  }

  /** Env for the owner's Harness commands: a Run's (or a Grilling session's) Run secrets, by name. */
  async env(owner: Owner): Promise<Record<string, string>> {
    if (owner.kind !== "run" && owner.kind !== "grilling") return {};
    const ws = owner.kind === "run" ? await this.workspaceOf(owner.id) : await this.conversationWorkspace(owner.id);
    if (!ws) return {};
    return Object.fromEntries((await this.secrets.revealAll("run_secret", ws)).map((s) => [s.name, s.value]));
  }

  /** Every secret value to scrub for a Run, briefly cached: events arrive many to the second. */
  async values(runId: string): Promise<string[]> {
    const hit = this.cache.get(runId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.values;
    const ws = await this.workspaceOf(runId);
    const values = ws ? [...(await this.secrets.revealAll("setup_secret", ws)), ...(await this.secrets.revealAll("run_secret", ws))].map((s) => s.value) : [];
    this.cache = new Map(this.cache).set(runId, { at: Date.now(), values });
    return values;
  }
}
