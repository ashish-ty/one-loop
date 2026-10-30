import { createServer } from "node:net";
import { and, eq, schema, sql } from "@one-loop/db";
import type { AppDeps } from "../context.js";

const PORTS_LOCK = 4_211_339;

export class PortPoolExhausted extends Error {}

/** Whether something outside one-loop already listens on this loopback port. */
function busyOnHost(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer();
    probe.once("error", () => done(true));
    probe.listen(port, "127.0.0.1", () => probe.close(() => done(false)));
  });
}

/** Leases a free host port from the pool for each named port. Two launches can't race: one lock, one transaction. */
export async function leasePorts(deps: AppDeps, owner: { kind: string; id: string }, ports: Array<{ name: string; port: number }>): Promise<Array<{ name: string; containerPort: number; hostPort: number }>> {
  if (!ports.length) return [];
  const { from, to } = deps.config.portPool;
  return deps.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${PORTS_LOCK})`);
    const out: Array<{ name: string; containerPort: number; hostPort: number }> = [];
    for (const p of ports) {
      const [existing] = await tx.select().from(schema.portLeases).where(and(eq(schema.portLeases.ownerKind, owner.kind), eq(schema.portLeases.ownerId, owner.id), eq(schema.portLeases.name, p.name)));
      if (existing) {
        out.push({ name: p.name, containerPort: p.port, hostPort: existing.port });
        continue;
      }
      const free = await tx.execute<{ port: number }>(sql`
        select g as port from generate_series(${from}::int, ${to}::int) g
        where not exists (select 1 from port_leases l where l.port = g) order by g`);
      // A port something else on the host holds would fail the launch: skip it.
      let port: number | undefined;
      for (const row of free.rows) {
        if (await busyOnHost(row.port)) continue;
        port = row.port;
        break;
      }
      if (!port) throw new PortPoolExhausted(`No free port in ${from}–${to}.`);
      await tx.insert(schema.portLeases).values({ port, ownerKind: owner.kind, ownerId: owner.id, name: p.name, containerPort: p.port });
      out.push({ name: p.name, containerPort: p.port, hostPort: port });
    }
    return out;
  });
}

export async function releasePorts(deps: AppDeps, owner: { kind: string; id: string }): Promise<void> {
  await deps.db.delete(schema.portLeases).where(and(eq(schema.portLeases.ownerKind, owner.kind), eq(schema.portLeases.ownerId, owner.id)));
}

/** A Run's Preview URL for one named port: https://<run>-<port>.<preview-domain>. */
export function previewUrl(deps: AppDeps, shortId: string, name: string): string {
  const base = new URL(deps.config.publicUrl ?? `https://${deps.config.appDomain}`);
  const port = base.port ? `:${base.port}` : "";
  return `${base.protocol}//${shortId}-${name}.${deps.config.previewDomain}${port}`;
}
