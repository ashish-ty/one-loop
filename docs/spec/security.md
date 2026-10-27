# Security: Roles, login, secrets and trust

Sources: [Roles](https://github.com/ashish-ty/one-loop/issues/12), [git providers](https://github.com/ashish-ty/one-loop/issues/6), [secrets](https://github.com/ashish-ty/one-loop/issues/23), [Docker Run containers](https://github.com/ashish-ty/one-loop/issues/5), ADRs [0009](../adr/0009-v1-trusts-the-repositories-it-runs.md), [0012](../adr/0012-one-owner-answers-for-a-run.md), [0013](../adr/0013-fixed-roles-assigned-in-one-loop.md), [0014](../adr/0014-workspace-access-is-the-repo-gate.md), [0019](../adr/0019-harness-credentials-stay-behind-a-model-proxy.md), [0020](../adr/0020-no-git-credentials-in-the-run-container.md), [0021](../adr/0021-repo-harness-config-limited-to-instructions-and-skills.md), [0028](../adr/0028-run-containers-have-open-egress.md), [0029](../adr/0029-git-identity-for-builds-and-pull-requests.md).

## Trust model

- v1 **trusts the repositories** it runs (the company's own), so runc plus the hardened template is the default and gVisor is opt-in. A shared-kernel escape is an accepted risk.
- v1 **does not trust the agent.** Every rule below assumes a Harness may misbehave: it never holds push credentials, model keys, the gateway token, or Environment secrets, and its repo config can't change its tools rule.
- The **launcher** is root-equivalent. It is small, reviewed, reachable only by a unix socket, and builds every container from a fixed template.

## Roles

Fixed and assigned in one-loop: **Admin ⊃ Builder ⊃ Contributor**. Never mapped from git-host teams or groups.

| Role | May |
| --- | --- |
| **Contributor** | Raise Runs of any Catalog Loop on any Workspace. Use Grilling, and skip it where the Loop says optional. Start Maps, and claim and work their Tickets. Save Personal Loops. Cancel, steer and Retry their own Runs, and Retry anyone's Cancelled Run (becoming its new Owner). |
| **Builder** | Also: save, edit and publish Catalog Loops; set each Loop's Grilling setting; import and export YAML; create and edit Workspaces within capacity, their secrets, and rebuild Snapshots; act on Catalog requests. |
| **Admin** | Also: invite and remove Members and assign Roles; connect Repositories; define Environments, Baselines, allow lists and Environment secrets; manage Harness credentials, the default and Grilling Harness and model, and the Grilling cap; set capacity, retention and gVisor; hide Starter Loops; pause all Runs; cancel any Run; manage Environment queues. |

- **Answering** belongs to the Owner, never a Role. Admins can cancel a Run but not answer for it ([ADR 0012](../adr/0012-one-owner-answers-for-a-run.md)).
- **Visibility:** every Member sees every Run (activity, Brief, and its PR/MR link) and may open its Previews, read-only.
- **Repo access:** Workspace access is the only gate; a Member's own git-host access isn't checked at raise ([ADR 0014](../adr/0014-workspace-access-is-the-repo-gate.md)). On GitLab, a Run whose Owner lacks access fails at checkout or push.
- The API enforces every rule; the UI only hides what a Role can't do.

## Login

- OAuth through GitHub (the GitHub App) or GitLab (the instance-wide OAuth application). No local accounts.
- **Invite-only:** an Invite names a git-host username and a Role. A login with no Invite is refused. The first Admin is named in the install config, so nobody claims a fresh Instance by reaching it first.
- Sessions are server-side, in an HTTP-only, secure, SameSite cookie on the app domain. Previews live on a separate parent domain and reach login through a short-lived signed token, so code in a Preview can never read the session cookie ([ADR 0018](../adr/0018-previews-live-on-a-separate-domain.md)).
- Leavers lose access when an Admin removes them.

## Secrets

- **Storage:** Postgres, AES-256-GCM, under a master key read from a file named in the install config and never stored in the DB or in a backup.
- **Management:** Admins set Harness credentials and Environment secrets; Builders set Workspace secrets. Values are write-only: the UI shows name, scope, last 4 characters, and who changed it when, and can only replace or delete. Every change is an audit event without the value. Minimum 8 characters, so redaction works.

| Secret | Reaches | Never reaches |
| --- | --- | --- |
| **Harness credential** | The model proxy in the app | Any container |
| **Setup secret** | Setup steps, start steps and Services, as tmpfs files deleted afterwards (Services get theirs from the launcher at create) | The Harness, its commands, the Snapshot |
| **Run secret** | Also the env of commands the Harness spawns, so the agent can read it. The UI warns it may reach the model provider | Environments |
| **Environment secret** | The launcher's compose verb only | Any Run, the gateway, the Harness |
| **Git tokens** | The one-shot git helper, for one command | The Run container |
| **Gateway token** | The runner (uid A) | The Harness (uid B) |

- **Model proxy:** the Harness's base URL is the proxy at host-gateway, and its key is a per-Run proxy token: issued on each container start, revoked on stop, pause or cancel, scoped to the Run's credential and models, and refused once a cost Stop rule trips.
- **Git helper:** clone, the start-step fetch, and Gated pushes run in a short-lived container that mounts the checkout, receives the token for that one command, and runs git with a clean config that ignores the checkout's `.git/config` and hooks. The agent can't fetch new remote refs mid-Run.
- **Grilling** gets its own proxy token and, once a Workspace is chosen, that Workspace's Run secrets.

## Git identity

- **Builds:** GitHub App installation tokens; on GitLab, the connecting Admin's stored token, as the Repository's credential, used only for Snapshot builds ([ADR 0029](../adr/0029-git-identity-for-builds-and-pull-requests.md)).
- **Runs:** GitHub App installation tokens narrowed to the Workspace's repos (1 hour); on GitLab the Owner's refreshed OAuth token.
- **Commits** are authored as the Owner (git-host name and noreply email) with one-loop as committer. GitHub PRs are opened by the App bot, and their body names the Owner and links the Run. GitLab MRs are opened as the Owner.

## Redaction

1. The runner scrubs every Run-visible secret (raw, base64 and URL-encoded) before an event leaves the container.
2. The app scrubs again with every secret it knows for the Run before writing `run_events`, logs on the data volume, and launcher or deploy logs.
3. The app masks high-confidence token shapes (`ghs_`, `glpat-`, `sk-ant-`, ...). No entropy scanning.

## Egress

Open ([ADR 0028](../adr/0028-run-containers-have-open-egress.md)). "Web access: no" denies the Harness's web tools only, not shell network access, and the UI says so. An Admin can deny web tools Instance-wide.

## Engineering defaults

Not map decisions; ordinary web-app hygiene the build follows without asking.

- CSRF protection on every state-changing request, on top of SameSite cookies.
- Every request body is validated by its zod schema at the API boundary, and errors never echo secret values.
- Rate limits on login and, per token, on the model proxy.
