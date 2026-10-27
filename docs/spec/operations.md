# Operations

Sources: [operating an Instance](https://github.com/ashish-ty/one-loop/issues/24), [system architecture](https://github.com/ashish-ty/one-loop/issues/16), [Workspaces](https://github.com/ashish-ty/one-loop/issues/14), ADRs [0016](../adr/0016-one-app-process-and-postgres-for-everything.md), [0023](../adr/0023-upgrades-keep-runs-running.md), [0024](../adr/0024-backups-leave-out-run-volumes-and-the-master-key.md).

## Install

1. Run the preflight as a command on the host.
2. Write the install config: app domain, preview domain, TLS mode, git host settings (GitHub App id and private key; GitLab base URL and OAuth application), the first Admin's git-host username, the path to the master key file, and the port pool range.
3. Set wildcard DNS and a certificate for the preview domain (Caddy can do it).
4. `docker compose up`. Migrations run at app start.

## Preflight

The launcher runs it on every start; it can also run as a command before install.

- **Hard** (startup stops): cgroup v2; the minimum Docker version.
- **Soft** (a warning on the status page): no xfs with `pquota` (disk is watched, not enforced), gVisor missing while enabled, and similar.

## Upgrade and rollback

- `compose pull` + `up`, **no drain**. Run containers keep running through app and launcher restarts; runners reconnect and replay by seq.
- The gateway accepts its own runner protocol and the previous release's (N-1). Upgrades go one release at a time. A Run whose runner is older fails on reconnect or resume with "too old for this version".
- A changed `run-base` rebuilds every Workspace's Snapshot, one at a time, behind Runs, through admission. Until a Workspace's new Snapshot is built, its Runs start from the last good one.
- Migrations go **forward only**. Before applying any, the app writes a pg_dump. Rollback is the previous image tag plus that dump, restored with one CLI command, losing what was written since.

## Backup and restore

- **Nightly built-in backup:** pg_dump plus the app data volume (full logs), to a mounted backup directory, keeping 7 copies by default. The Admin copies them off the host.
- **Not backed up:** Run volumes, Snapshots, Environment data, and **never the master key**. The UI warns that a backup without the key can't recover any secret.
- **After a restore,** the reconcile loop checks every unfinished Run. If its volumes still exist, it becomes Paused with an Inbox item for its Owner. Otherwise it ends Failed, "lost in restore"; its Lease is released and the Environment resets to Baseline as usual. Retry raises a linked new Run.

## Retention

All Admin-settable.

| Data | Kept |
| --- | --- |
| Run records, Briefs, Proof results, Gated action history, audit events | Forever |
| `run_events` of ended Runs | 180 days, then only the Run's summary remains |
| Full logs on the data volume | 30 days |
| Done Inbox items | 90 days |
| Ended-Run volumes | 7 days |
| Conversations | 50 per Member, 90 days idle, never while a Run or Map they raised is open |
| Snapshots | Current, last good, and any an unfinished Run started from |

## Monitoring

- An in-app **Admin status page**: component health, capacity used against allocatable, Run queue depth and head wait, disk per volume, Snapshot builds, backup age, model proxy errors, and preflight warnings.
- `/healthz` for Docker's healthcheck and any outside uptime check. **No Prometheus endpoint** in v1.
- **Alerts** are a banner for Admins across the app, linking to the status page, until resolved. The Inbox stays about a Member's own things.

## Host disk

- **85%** (configurable): admission and Snapshot builds stop; Runs wait in the Run queue with reason "host disk low"; ended-Run volumes and unused Snapshots are pruned oldest first, ahead of retention; Admins see the banner.
- **95%:** running Runs are stopped with their volumes kept and go back to the Run queue (no Inbox item, as this isn't a Stop rule). They resume on their own once there is room.
- The Admin's move is to add disk or lower retention.
