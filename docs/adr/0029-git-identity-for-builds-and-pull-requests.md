# Git identity: Repository credentials for builds, the Owner credited on every commit

Snapshot builds and nightly rebuilds belong to no Run, so they have no Owner to borrow a token from. On GitHub they use a GitHub App installation token, like Runs. On GitLab, the Admin who connects a Repository authorises one-loop once, and that Admin's refreshed OAuth token is stored, encrypted, as the **Repository's credential**. It is used only for Snapshot builds, never for Runs. The Repository page names whose token it is. If that Admin is removed or their token stops working, the Repository shows "needs reconnecting" and its Workspaces keep their last good Snapshot.

A Run's commits are authored as its Owner (their git-host name and noreply email), with one-loop as the committer. On GitHub the App bot opens the pull request, and its body names the Owner and links the Run. On GitLab the Owner's token opens the merge request, so it is theirs. We chose this to keep ADR 0014: Workspace access is the only gate, so a GitHub Run must not fail because its Owner can't push.

## Considered Options

- **A group or project access token pasted per GitLab Repository:** not tied to a person, but it needs Maintainer access and a PAT to create, expires by the day, and needs Premium on gitlab.com.
- **The token of the last Builder to save the Workspace:** no extra step for Admins, but a Workspace would quietly depend on whoever touched it last.
- **Open GitHub PRs with the Owner's user token:** the PR would show the Owner on both hosts, but a Run would fail whenever its Owner can't push, against ADR 0014.
