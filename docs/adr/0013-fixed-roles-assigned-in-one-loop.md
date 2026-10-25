# Fixed Roles, assigned in one-loop, invite-only login

v1 has three fixed Roles: Admin, Builder, and Contributor. Each includes everything the ones below it may do, and every Member holds exactly one. Admins assign Roles in one-loop. They are never mapped from GitHub teams or GitLab groups. A person logs in only with an Invite naming their git-host username. The first Admin is named in the install config, so nobody can claim a fresh Instance by reaching it first. Leavers lose access when an Admin removes them. Removal cancels their active and paused Runs, because only an Owner can answer a Run (ADR 0012). We chose this so that both git hosts behave the same and one-loop needs no extra org-read scopes. A single company gains little from custom Roles. The cost is double bookkeeping against the git host, and a leaver an Admin forgets to remove keeps access as long as their git account works.

## Considered Options

- **Custom Roles, or fixed Roles plus per-resource grants:** rejected for v1. Both need a permission matrix UI and much more testing. Fixed Roles can grow into custom ones later.
- **Roles mapped from git teams/groups, or login gated by org/group membership:** rejected. GitHub and GitLab differ, membership sync lags, and it needs scopes on both hosts.
- **First login becomes Admin:** rejected. Anyone who reaches the URL first would take the Instance.

## Consequences

- Removing a Member cancels their Runs, which releases their Leases and queue places. Their catalog Loops stay, and their Personal Loops are kept but hidden. Anyone may Retry a cancelled Run and become its new Owner.
- Every saved Loop version records who saved it. Builders may edit a Loop that is on an Environment's allow list, and the new version deploys without an Admin's sign-off.
