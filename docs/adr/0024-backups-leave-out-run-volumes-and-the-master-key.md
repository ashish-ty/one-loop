# Backups leave out Run volumes and the master key, and a restore reconciles Runs by volume

one-loop backs itself up every night: a pg_dump plus the app data volume (full logs), written to a mounted backup directory that keeps the last 7 copies by default. The Admin copies them off the host. Run volumes, Snapshots, and Environment data are not backed up: Snapshots can be rebuilt, Environments reset to their Baseline, and Run volumes are large and short-lived. The master key is never in a backup, so a stolen backup doesn't expose any secrets. The Admin must keep the key separately, and the UI says that a backup without it can't recover any secret. After a restore, the reconcile loop checks every Run the database still shows as unfinished. If the Run's volumes still exist, it becomes paused with an Inbox item for its Owner. Otherwise it ends as Failed, "lost in restore", and Retry raises a linked new Run. This way a same-host rollback keeps the agent work that is still on disk, and a restore after losing the host still ends every Run cleanly.

## Considered Options

- **Back up Run volumes too:** paused Runs would survive losing the host, but backups would be many times larger for work that Retry can redo.
- **Document backups only:** less to build, but it is easy to forget the master key or the data volume.
- **Fail every unfinished Run on restore:** simpler, but a quick rollback would throw away hours of work that is still on disk.
