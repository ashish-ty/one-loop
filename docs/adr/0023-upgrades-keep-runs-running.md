# Upgrades keep Runs running, with N-1 runners and forward-only migrations

An upgrade is `compose pull` + `up`, with no drain step. Run containers belong to the launcher's template, not the app, so restarting the app or the launcher leaves them running, and their runners reconnect to the gateway and replay by sequence number. A Run keeps the Snapshot it started from, so after an upgrade an older runner talks to a newer gateway. The gateway therefore accepts the runner protocol of its own release and the one before it (N-1). Upgrades go one release at a time, and a Run whose runner is older than N-1 fails on reconnect or resume with a reason saying it is too old. Migrations go forward only. Before applying any, the app writes a pg_dump, and rolling back means the previous image tag plus that dump, losing what was written since. We chose this because paused Runs can wait days for their Owner, so requiring a drain would block upgrades, and keeping every migration compatible with the previous app would cost care on every release for a rare rollback.

## Considered Options

- **Drain before upgrading:** no Run spans two versions, but long turns and days-long pauses hold up every upgrade.
- **Negotiate any past runner protocol:** no limit on skipping releases, but compatibility code piles up forever.
- **Expand/contract migrations:** rolling back one release needs no restore, but every column change takes two releases.

## Consequences

- A changed `run-base` makes every Workspace's Snapshot rebuild. The builds go through admission one at a time, behind Runs, and until a Workspace's new Snapshot is built its Runs start from the last good one.
- A rollback restore is a restore like any other, so unfinished Runs are reconciled as ADR 0024 describes.
