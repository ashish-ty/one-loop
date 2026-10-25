# One app process, a launcher, and Postgres for everything

An Instance runs four containers: Caddy, one `app`, the `launcher`, and Postgres. The `app` is a single Node process that serves the web UI, the API, the orchestrator (Run queue, admission, timers, reconcile loops), the Run gateway, and the Preview proxy. Postgres is the only stateful service. It holds the domain data, the durable job queue and timers (a Postgres job queue), live fan-out (LISTEN/NOTIFY), and Run activity as an append-only events table that SSE replays by sequence number. We chose this because v1 is single-host on-prem, so one process and one store keep install, backup and upgrade small, and jobs commit in the same transaction as the state they change. Only one app runs per Instance: the orchestrator holds a Postgres advisory lock, so an accidental second copy stays passive. HA is not a v1 goal.

## Considered Options

- **Split web / API / worker / gateway services:** independent scaling and restarts, but more inter-service APIs and moving parts than one host needs.
- **Redis + BullMQ or NATS for jobs and events:** mature queues and real streams, but another stateful service to back up, and jobs are not transactional with DB state.
- **SQLite:** no DB container, but a single writer and no NOTIFY, which is risky for port leases and admission.
- **Run events in per-Run files:** keeps the DB small, but replay and backups span two stores. Instead, large payloads (long tool output, container logs) are capped in the row and kept in full on an app data volume.

## Consequences

- In-process modules (`domain`, `db`, `protocol`, ...) keep the boundaries, so a later split, or v2 cloud behind the same launcher API, doesn't require a rewrite.
- Going multi-replica would need sticky SSE and gateway connections and fan-out through NOTIFY only, which v1 doesn't build.
