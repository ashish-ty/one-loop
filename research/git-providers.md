# GitHub and GitLab: login, repo access, and PRs/MRs

Research for issue #6. Question: what GitHub (GitHub App vs OAuth App) and GitLab (OAuth application, including self-hosted GitLab) offer for Member login, listing reachable repositories, short-lived tokens for cloning and pushing inside a Run, opening PRs/MRs, org/group membership usable for Roles, and rate limits. The output is the common surface one git-provider interface could expose, and where the two providers diverge.

All claims come from first-party docs (docs.github.com, docs.gitlab.com), fetched 2026-10-25. Sources are listed at the end and cited inline as [S1], [S2], and so on.

## TL;DR

- **Login:** both providers support a standard OAuth 2.0 authorization-code flow. GitLab adds OIDC (`openid` scope) with group claims [S9][S10]. GitHub has no OIDC login for third-party apps: identity comes from `GET /user` with an OAuth access token [S3][S5].
- **Repo access inside a Run:** GitHub App *installation tokens* are the best fit. They expire after 1 hour, can be narrowed per request to specific repositories (up to 500) and permissions, and work for `git clone`/`push` as `x-access-token:<token>` [S2][S4]. GitLab has no app-installation concept. The closest equivalents are the Member's own OAuth token (2-hour access token plus refresh, used as `oauth2:<token>`) [S11], or a *project/group access token* created by API with day-granularity expiry [S12][S13].
- **PRs/MRs:** `POST /repos/{owner}/{repo}/pulls` (`head`, `base`, `title`; GitHub App permission "Pull requests: write") [S6][S8] and `POST /projects/:id/merge_requests` (`source_branch`, `target_branch`, `title`) [S14].
- **Membership for Roles:** GitHub uses org members and teams (`read:org` scope, or the GitHub App org permission "Members: read") [S5][S8][S7]. GitLab uses group/project members with numeric `access_level` 10-50 [S15], or OIDC `groups` claims [S10].
- **Rate limits:** GitHub gives 5,000 req/h per user token. Installation tokens get 5,000 req/h, scaling to 12,500 (15,000 on Enterprise Cloud) [S6b]. GitLab.com allows 2,000 authenticated req/min per user today. **Self-hosted GitLab limits are set by the operator** [S16].
- **Recommendation:** use a **GitHub App**, not an OAuth App. It handles login (user access token) and gives per-Run, repo-scoped, 1-hour installation tokens. On GitLab, use an **OAuth application** (instance-wide and *trusted* on self-hosted). For Run credentials, start with the Member's refreshed OAuth token and treat project access tokens as an optional "bot identity" mode.

## 1. Login (Member identity)

### GitHub OAuth App
- Web flow: `https://github.com/login/oauth/authorize`, then `POST https://github.com/login/oauth/access_token` [S3].
- Scopes are broad. With no scope, the token reads public info. `read:user` reads the profile, `user:email` reads email addresses, and `read:org` gives "Read-only access to organization membership, organization projects, and team membership" [S5].
- Token lifetime: "OAuth app tokens do not expire until the person who authorized the OAuth app revokes the token" [S1].

### GitHub App (user access token)
- Uses the same endpoints as the OAuth web flow [S3].
- GitHub Apps "use fine-grained permissions set on the application registration". The token gets the intersection of the app's and the user's permissions, and "No other scopes are supported for GitHub Apps" [S3].
- Lifetime: "By default, the user access token expires after 8 hours" (`expires_in: 28800`). The refresh token lasts about 6 months (`15897600` s). Expiry can be turned off as an optional feature [S3].
- Actions are attributed as performed "by the app on behalf of the user" [S1].

### GitLab OAuth application (GitLab.com and self-hosted)
- The application can be owned by a user, a group, or (self-hosted, admin) the instance. An instance-wide app can be marked **trusted**, which means "The user authorization step is automatically skipped" [S9].
- Flows: authorization code with PKCE (recommended, no secret needed), authorization code, and device grant (17.2+, GA in 17.9) [S11].
- Endpoints: `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, `/oauth/token/info`, `/oauth/userinfo` [S11].
- Login scopes: `read_user`, plus OIDC `openid`/`profile`/`email` [S9].
- OIDC claims include `groups` (all groups, including via ancestors), `groups_direct` (ID token), and `https://gitlab.org/claims/groups/{owner,maintainer,developer}` (userinfo) [S10].
- Access tokens expire (docs examples show `expires_in: 7200`). Refreshing rotates both the access and refresh tokens [S11].
- **Self-hosted:** the Instance needs a configurable base URL, because every endpoint is relative to the GitLab host.

## 2. Listing reachable repositories

| | Endpoint | Notes |
|---|---|---|
| GitHub App, installation token | `GET /installation/repositories` | Repos the installation can access [S7] |
| GitHub App, user token | `GET /user/installations/{installation_id}/repositories` | Repos the user can reach through that installation, with a per-repo `permissions` hash [S7] |
| GitHub OAuth App | `GET /user/repos` (with `repo` scope) | Bounded only by what the user can access. `repo` "Grants full access to public and private repositories including read and write access to code" [S5] |
| GitLab | `GET /projects?membership=true&min_access_level=30` | `min_access_level` filters to Developer+ (that is, can push) [S17] |

## 3. Short-lived tokens for clone/push inside a Run

### GitHub App installation access token (best fit)
- Sign a JWT with the app's private key, then call `POST /app/installations/{installation_id}/access_tokens` [S2].
- "The installation access token will expire after 1 hour" [S2].
- The optional `repositories` / `repository_ids` (max 500) and `permissions` body fields narrow the token. It can never exceed what the installation was granted [S2].
- Git over HTTPS: `https://x-access-token:TOKEN@github.com/owner/repo.git`, which needs the "Contents" permission [S4].
- Commits and PRs are attributed to the app's bot identity (`<app>[bot]`), not to the Member [S1].

### GitHub user access token (alternative)
- Lasts 8 hours and acts as the Member, limited to the app's permissions [S3]. Use this when the PR must be authored by the Member.

### GitLab, option A: Member's OAuth token
- Needs the `write_repository` scope for git, and `api` to open MRs (`write_repository` covers Git-over-HTTP only, "not through the API") [S9].
- Git: `https://oauth2:<token>@gitlab.example.com/group/project.git` [S11].
- Lifetime is about 2 hours, refreshable [S11]. It cannot be narrowed to one project: it carries the Member's full access within its scopes.

### GitLab, option B: project or group access token
- Created by `POST /projects/:id/access_tokens` with `name`, `scopes`, `access_level` (10-50, default 40), and `expires_at` (`YYYY-MM-DD`) [S13].
- Creating one needs a personal access token: "You cannot authenticate with a project access token". You also need Maintainer+ and cannot exceed your own role [S12][S13].
- Expiry has **date granularity**: it "expires at midnight UTC on that date". The maximum defaults to 365 days. You can revoke it immediately via API [S12].
- Each token creates a bot user that is a project member. Git accepts any non-blank username [S12].
- Self-hosted: available on any license. GitLab.com: Premium/Ultimate only [S12].
- For per-Run use: create the token at Run start and revoke it at Run end. The real lifetime is then the Run, but if revocation fails the leftover token can last up to about 24 h.

## 4. Opening PRs / MRs

| | GitHub | GitLab |
|---|---|---|
| Endpoint | `POST /repos/{owner}/{repo}/pulls` [S6] | `POST /projects/:id/merge_requests` [S14] |
| Required | `head`, `base`, `title` (or `issue`) [S6] | `source_branch`, `target_branch`, `title` [S14] |
| Cross-repo/fork | `head` as `user:branch` [S6] | `target_project_id` [S14] |
| Permission | GitHub App: "Pull requests: write" [S8]. OAuth: `repo` | `api` scope, Developer+ on the project |

## 5. Org/group membership (for Roles)

- **GitHub:** `GET /orgs/{org}/members`, `GET /orgs/{org}/members/{username}`, and `GET /user/memberships/orgs/{org}` (returns the user's role in the org) [S7b]. Teams: `GET /orgs/{org}/teams/{team_slug}/memberships/{username}`. GitHub Apps need the org permission "Members: read". `/user/memberships/orgs/{org}` works only with user access tokens [S8]. OAuth Apps need `read:org` [S5]. Membership is an org role (member/admin) plus team membership.
- **GitLab:** `GET /groups/:id/members/all` (includes inherited and invited members). `access_level`: 10 Guest, 15 Planner, 20 Reporter, 25 Security Manager, 30 Developer, 40 Maintainer, 50 Owner. When a user is in a group and its ancestors, "only their membership with the highest `access_level` is returned" [S15]. The OIDC `groups` claims give the same information at login without extra API calls [S10].
- Older self-hosted GitLab versions may not have the Planner (15) or Security Manager (25) levels, so map by numeric threshold rather than by exact value.

## 6. Rate limits

- **GitHub** [S6b]:
  - Unauthenticated: 60/h.
  - User tokens (PAT, OAuth App, GitHub App user token): 5,000/h shared per user, or 15,000/h for apps owned or approved by an Enterprise Cloud org.
  - Installation tokens: 5,000/h, plus 50/h per repo above 20 and per org user above 20, capped at 12,500/h (15,000/h on Enterprise Cloud).
  - Secondary limits: 100 concurrent requests, 900 points/min REST (writes cost 5), 80 content-creating requests/min and 500/h, and 2,000 OAuth token requests/h.
  - Each opened PR counts as "content creation".
- **GitLab.com** [S16]: currently 2,000 authenticated API req/min per user. Proposed plan limits (not yet in effect): Free 5,000/h (burst 100/min), Premium 15,000/h, Ultimate 25,000/h. Git HTTP clones and fetches are limited to 60 concurrent per repository [S18].
- **Self-hosted GitLab:** "instances have their own limits, which the operator of the instance controls" [S16].

## 7. Common provider-interface surface

```
interface GitProvider {
  // login
  authorizeUrl(state, pkce) / exchangeCode(code) -> {identity, tokens}
  refresh(tokens) -> tokens
  getIdentity(token) -> {id, username, email, name, avatar}

  // Roles
  listMemberships(identity) -> [{org_or_group, level: normalized}]

  // repo discovery
  listRepos(member) -> [{id, fullPath, defaultBranch, canPush}]

  // Run credentials
  mintRunCredential(repos[], access: read|write, ttl) -> {gitUsername, token, expiresAt, revoke()}

  // PR/MR
  openChangeRequest(repo, head, base, title, body) -> {number, url}
}
```

Normalization notes:
- Map GitHub's `admin`/`maintain`/`push`/`triage`/`pull` and GitLab's 10-50 onto one ordered level.
- `gitUsername` is `x-access-token` (GitHub App), `oauth2` (GitLab OAuth), or any non-blank value (GitLab project token).
- Call both PRs and MRs "change requests" in the interface. Add this term to GLOSSARY.md if it is adopted.

## 8. Where they diverge

| Concern | GitHub (App) | GitLab |
|---|---|---|
| Install/consent model | App installed on org, admin picks repos | No installation. OAuth app inherits user access; on self-hosted it can be instance-wide and trusted |
| Run token without a user | Installation token, 1 h, repo- and permission-scoped | Project/group access token. Needs PAT/Maintainer to create, day-granular expiry, creates a bot user per token |
| Token per-repo narrowing | Yes, per request | Only via project token (one project) or group token |
| Author of PR | App bot, or user (user token) | Member (OAuth) or project bot |
| Login identity protocol | OAuth + REST `/user` | OAuth + optional OIDC with group claims |
| Hosts | github.com (GHES not in scope here) | gitlab.com or any self-hosted base URL |
| Rate limits | Fixed, documented | Operator-defined on self-hosted |

## 9. Recommendation: GitHub App over OAuth App

Choose a GitHub App:
1. **Short-lived, scoped Run credentials.** An installation token can be minted per Run for exactly the Workspace's repositories with only Contents and Pull requests write, and it dies in 1 hour [S2]. An OAuth App token with `repo` never expires and reaches every repo the Member can access [S1][S5].
2. **One app does both jobs.** The same GitHub App gives Members login (user access token, 8 h plus refresh) and Run credentials [S3].
3. **Higher, scaling rate limits** for installation tokens [S1][S6b].
4. **Org-admin control.** The installer chooses which repositories one-loop may touch [S1]. This fits a single-company Instance.

Trade-offs:
- Each Instance must register its own GitHub App (private key, app ID, webhook secret). A manifest flow can make setup easier.
- PRs are authored by `<app>[bot]` unless the Run uses the Member's user token. Decide whether Proof or approval needs Member authorship.

For GitLab:
- Register one OAuth application. On self-hosted, make it instance-wide and trusted.
- Request `openid profile email read_user api write_repository`.
- Default Run credential: the Member's refreshed OAuth token, injected into the container for the Run.
- Optional hardening: a per-Run project access token, revoked at Run end. On self-hosted it needs an admin or service PAT to create; on GitLab.com it needs Premium.

## Sources

- [S1] GitHub: Deciding when to build a GitHub App. https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app
- [S2] GitHub: Generating an installation access token. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app
- [S3] GitHub: Generating a user access token for a GitHub App. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
- [S4] GitHub: Authenticating as a GitHub App installation. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation
- [S5] GitHub: Scopes for OAuth apps. https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps
- [S6] GitHub REST: Pulls. https://docs.github.com/en/rest/pulls/pulls
- [S6b] GitHub REST: Rate limits. https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- [S7] GitHub REST: App installations. https://docs.github.com/en/rest/apps/installations
- [S7b] GitHub REST: Organization members. https://docs.github.com/en/rest/orgs/members
- [S8] GitHub: Permissions required for GitHub Apps. https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
- [S9] GitLab: Configure GitLab as an OAuth 2.0 provider. https://docs.gitlab.com/integration/oauth_provider/
- [S10] GitLab: GitLab as an OpenID Connect identity provider. https://docs.gitlab.com/integration/openid_connect_provider/
- [S11] GitLab: OAuth 2.0 identity provider API. https://docs.gitlab.com/api/oauth2/
- [S12] GitLab: Project access tokens. https://docs.gitlab.com/user/project/settings/project_access_tokens/
- [S13] GitLab: Project access tokens API. https://docs.gitlab.com/api/project_access_tokens/
- [S14] GitLab: Merge requests API. https://docs.gitlab.com/api/merge_requests/
- [S15] GitLab: Group and project members API. https://docs.gitlab.com/api/members/
- [S16] GitLab: GitLab.com rate limits. https://docs.gitlab.com/user/gitlab_com/rate_limits/
- [S17] GitLab: Projects API. https://docs.gitlab.com/api/projects/
- [S18] GitLab: GitLab.com settings. https://docs.gitlab.com/user/gitlab_com/
