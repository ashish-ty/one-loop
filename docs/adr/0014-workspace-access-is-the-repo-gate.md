# Workspace access, not git-host access, gates repositories

Any Member may raise a Run on any Workspace. one-loop doesn't check whether that Member can read or push the Workspace's repositories on the git host. On GitHub, Runs use GitHub App tokens, so an agent can read and change repos the Member can't see. We accepted this because v1 serves one company that trusts the people it invites. A per-raise permission check across two hosts adds latency, caching, and confusing failures. Which repos agents may touch is decided by who may connect Repositories (Admins) and who may build Workspaces (Builders). A Member's own git-host access doesn't decide it.

## Considered Options

- **Check the Member's git-host read/write access at raise:** rejected for v1. It is safer, but it costs an API round-trip per raise and behaves differently on GitHub and GitLab.
- **Admins grant Workspace use per Member or Role:** rejected. It duplicates what the git host already knows and adds scoped grants, which fixed Roles avoid (ADR 0013).

## Consequences

- Every Member can see every Run, its diffs, and its Previews (read-only), so nothing is hidden by repo.
- On GitLab the default Run credential is still the Owner's token. There, a Run whose Owner lacks access fails at checkout or push, where a GitHub Run would succeed.
