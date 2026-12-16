# Architecture and Docker packaging

Sources: [system architecture](https://github.com/ashish-ty/one-loop/issues/16), [Docker Run containers](https://github.com/ashish-ty/one-loop/issues/5), [Adapter contract](https://github.com/ashish-ty/one-loop/issues/10), [Archon gap](https://github.com/ashish-ty/one-loop/issues/19), ADRs [0004](../adr/0004-one-acp-adapter-in-a-run-runner.md), [0016](../adr/0016-one-app-process-and-postgres-for-everything.md), [0017](../adr/0017-app-runs-on-the-host-network.md), [0018](../adr/0018-previews-live-on-a-separate-domain.md), [0019](../adr/0019-harness-credentials-stay-behind-a-model-proxy.md), [0020](../adr/0020-no-git-credentials-in-the-run-container.md).

## Containers on the host

```mermaid
flowchart LR
  B([Browser]) -->|HTTPS app domain| C[Caddy]
  B -->|HTTPS preview domain| C
  C --> APP
  subgraph APP["app (host network, one Node process)"]
    UI[SPA + REST API + SSE]
    ORC[Orchestrator: Run queue, admission, timers, reconcile]
    GW[Run gateway: WebSocket JSON-RPC]
    MP[Model proxy]
    PP[Preview proxy]
  end
  APP -->|loopback| PG[(Postgres)]
  APP -->|HTTP on unix socket, typed verbs| L[launcher: only Docker socket holder]
  L --> RC[Run containers + Services, one network per Run]
  L --> GH[git helper, one-shot]
  L --> SB[Snapshot builds]
  L --> GC[Grilling containers]
  L --> ENV[Environment Compose stacks]
  RC -->|dials host-gateway, per-Run token| GW
  RC -->|base URL, per-Run proxy token| MP
  PP -->|loopback ports| RC
```

An Instance is four always-on containers: **Caddy**, one **app**, the **launcher**, and **Postgres**.

- **app:** one Node process serving the SPA, the REST API, SSE, the orchestrator (Run queue, admission, Inbox expiry and other timers, reconcile loops), the Run gateway, the model proxy and the Preview proxy. It runs on the **host network**, so it reaches loopback-bound Preview ports and accepts runners at host-gateway. The orchestrator takes a Postgres advisory lock, so a second app stays passive. Linux only; no HA.
- **launcher:** the only holder of the Docker socket, and so root-equivalent. It has **no TCP port**. It serves fixed typed verbs over HTTP on a unix socket in a shared volume and never accepts raw Docker specs. Verbs: start, stop and remove Run containers and Services; run the git helper; build Snapshots; start and stop Grilling containers; connect and disconnect an Environment network; compose build, up and down for Environments; list by label; preflight.
- **Postgres:** the only stateful service. Domain data, a Postgres job queue (pg-boss or graphile-worker class) for durable jobs and timers, LISTEN/NOTIFY for live fan-out, and `run_events`. Listens on loopback only.
- **Caddy:** TLS through ACME where reachable, or admin-supplied or internal-CA certificates. It can be turned off for a company's own reverse proxy.

## The hardened template

Every container the launcher creates (Run, Service, git helper, Snapshot build, Grilling, Environment build) comes from one fixed template ([Docker Run containers](https://github.com/ashish-ty/one-loop/issues/5), [ADR 0009](../adr/0009-v1-trusts-the-repositories-it-runs.md)):

- `Privileged=false`, `--cap-drop ALL`, `no-new-privileges`, a non-root user, no host bind mounts, no Docker socket.
- `--cpus` and `--memory` from the Workspace, `--memory-swap` equal to `--memory`, and always a `--pids-limit`. OOM kills are reported to the Run.
- Disk is a hard quota on xfs with `pquota`; elsewhere it is watched and a Run that goes over is stopped.
- runc by default; an Admin may switch the whole Instance to gVisor.
- Labels for the Instance id and the Run (or Environment, or build) id. No `--rm`, so the exit code, OOM status and logs are collected first. A reconcile loop removes orphans by label at startup and on a timer, with a `prune --filter label=... --filter until=24h` backstop.
- Egress is open ([ADR 0028](../adr/0028-run-containers-have-open-egress.md)). Each Run gets its own bridge network; Runs never join a control-plane network.

## Run container internals

- **Image:** the Workspace's Snapshot, built on `run-base` (the runner plus pinned Claude Code, opencode, and Pi with pi-acp).
- **runner** (uid A): holds the bootstrap per-Run gateway token, pulls Workspace secrets over the gateway, hosts the generic ACP Adapter and the MCP server for `submit_output` and the Proposal tools, spawns the Harness over stdio, and scrubs secrets from every event before it leaves.
- **Harness** and everything it spawns (uid B): can't read the gateway token. Its model base URL points at the model proxy, with a per-Run proxy token as its key.
- **Volumes:** the checkout, the Harness session state, and Service data. They outlive the container and are kept 7 days after the Run ends.

## Protocols

All message schemas are shared zod types in `packages/protocol`.

- **Runner ↔ gateway:** one WebSocket per Run container, JSON-RPC, dialled at host-gateway with the per-Run token. Events carry sequence numbers, so a runner reconnects and replays after an app restart. Control calls (prompt, cancel, interrupt, Steering note, resume) travel the same way. The gateway accepts its own release's protocol and the previous one (N-1, [ADR 0023](../adr/0023-upgrades-keep-runs-running.md)).
- **App ↔ launcher:** HTTP on the unix socket, typed verbs only.
- **Browser ↔ app:** REST (Fastify, OpenAPI generated from the zod schemas) for reads and actions, and **SSE** for live views, replayed from `run_events` by `Last-Event-ID`. Chat turns, Steering notes and Inbox answers are plain POSTs.
- **Harness ↔ model proxy:** the provider's own HTTP API, forwarded verbatim (streaming and `anthropic-beta` headers included) with the real Harness credential added. Claude Code reaches it through `ANTHROPIC_BASE_URL`, opencode through `provider.<id>.options.baseURL`, Pi through `providers.<id>.baseUrl` in its `models.json`.
- **Preview:** `https://<run>-<port>.<preview-domain>`, a different parent domain from the app's, with wildcard DNS and certificate. Login reaches it through a short-lived signed token handed off from the app ([ADR 0018](../adr/0018-previews-live-on-a-separate-domain.md)).

## Stack and repo layout

- Backend: **Fastify** with a zod type provider. DB: **Drizzle**, with generated SQL migrations checked in and run at app start. Frontend: a **Vite React SPA** with TanStack Router and Query, built to static files the app serves.
- A **pnpm + Turborepo** monorepo:

```
apps/
  app/          Fastify: API, SSE, orchestrator, gateway, model proxy, Preview proxy
  web/          Vite React SPA
  launcher/     unix-socket service over the Docker API
  runner/       in-container runner: ACP Adapter host, MCP tools, redaction
packages/
  domain/       pure rules: Loop schema and validation, Run states, Stop rules, admission
  db/           Drizzle schema and migrations
  protocol/     gateway, launcher and SSE schemas
  adapter-acp/  the generic ACP Adapter
    profiles/claude-code, profiles/opencode, profiles/pi (+ pi-gate), profiles/fake (test-only)
  git-providers/ the shared provider interface, GitHub, GitLab
  starter-loops/ the four Starter Loops as YAML
deploy/
  compose.yaml, Caddyfile, install config example
test/
  fake-model/, fake-git-host/, fixtures/ (eval repos)
```

In-process module boundaries (`domain`, `db`, `protocol`, ...) keep a later split, or v2 cloud behind the same launcher API, from needing a rewrite.

## Git provider interface

Both hosts behind one interface in `packages/git-providers` ([git providers](https://github.com/ashish-ty/one-loop/issues/6)):

- `login` (OAuth authorization code), `refresh`, `getIdentity`.
- `listRepos(canPush)`: GitHub `GET /installation/repositories`; GitLab `GET /projects?membership=true&min_access_level=30`.
- `mintRunCredential(repos, access, ttl)` → `{gitUsername, token, expiresAt, revoke}`. GitHub: an App installation token narrowed to the Workspace's repos, 1 hour, git user `x-access-token`. GitLab: the Owner's refreshed OAuth token, git user `oauth2`.
- `mintBuildCredential(repo)`: GitHub installation token; GitLab the Repository's credential ([ADR 0029](../adr/0029-git-identity-for-builds-and-pull-requests.md)).
- `openChangeRequest(repo, head, base, title, body)`, `postIssueComment`, `fetchIssue`.
- The GitLab base URL is set per Instance. Use one GitHub App (login with an 8-hour user token plus refresh, and installation tokens for Runs) and one instance-wide, trusted GitLab OAuth application with scopes `openid profile email read_user api write_repository`.

## Release

Three images on one version: `app` (API plus built SPA), `launcher`, and `run-base`. Install is `compose.yaml` plus one config file plus `docker compose up`. A changed `run-base` rebuilds every Snapshot ([operations](operations.md)).
