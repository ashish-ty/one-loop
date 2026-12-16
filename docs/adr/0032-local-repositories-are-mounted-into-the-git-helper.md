# Local repositories are mounted into the git helper, and their branch is the hand-over

An Admin may connect a git repository on the Instance's own host by its absolute path, as well as GitHub and GitLab repositories. It is a third git host, `local`, with no login, no tokens, no pull requests and no issues. Only the one-shot git helper (ADR 0020) ever sees the path: the launcher bind-mounts it at the same path, read-only for clone, checkout and inspect and read-write for push, and lets git use `file://` for that repo alone. Runs, Grilling, Snapshot builds and Environments still work on their own clone in a volume, so the developer's checkout and uncommitted work are never touched. A push writes the Run's `one-loop/…` branch into the repo. `open_change_request` has no host to open on, so on a Workspace of local repos it becomes "mark the Run's branch ready": the branch is the hand-over, and the developer reviews and merges it with git.

## Considered Options

- **Mount the developer's checkout into the Run container:** fastest feedback, but the agent would edit the working tree in place, clash with uncommitted work, and lose the Run's isolation and Retry.
- **Keep the work inside one-loop only:** nothing written to the repo, but every Run ends with a diff to apply by hand.
- **Allow only paths under one configured root:** a tighter boundary; rejected because the Admin wanted to connect any repo on the machine. Instead the path must be at least two plain segments outside the system directories the helper itself uses (`/etc`, `/usr`, `/opt`, `/workspace`, `/var/lib/docker` and the like), and every connect is audited.

## Consequences

- The launcher, not the app, checks the path: the app runs in a container and can't see the host's files. It reports a path that is missing, not a repo, or not shared with Docker in words an Admin can act on.
- The helper runs as uid 1000. On Docker Desktop the bind mount maps that to the developer; on a Linux host a push writes objects owned by uid 1000, so a repo owned by another uid refuses the push.
- Triage and other issue-based Loops need GitHub or GitLab: a local repo has no issues.
- A Workspace that mixes local and git-host repos opens PRs/MRs on the hosts and pushes the branch into the local ones.
