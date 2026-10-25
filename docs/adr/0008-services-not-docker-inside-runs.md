# Runs get declared Services, not Docker inside the Run

A Workspace may declare Services (CI-style containers such as Postgres or Redis) that one-loop starts on the Run's own network, under the same hardened template, limits and admission as the Run. A Run never gets a Docker engine of its own in v1, so tests that start containers themselves (testcontainers, docker compose) won't run. Docker-in-Docker needs `--privileged`, which gives full host access. Sysbox would make it safe, but it adds a host runtime that only the community supports. Services cover the common need: a test suite that wants a database.

## Considered Options

- **Opt-in Sysbox per Workspace:** covers testcontainers and compose, but it becomes a second runtime to install and support, and it can't be combined with gVisor.
- **Docker-in-Docker:** rejected; it is root on the host.
