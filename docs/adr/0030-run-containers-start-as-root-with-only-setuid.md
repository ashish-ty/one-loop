# Run containers start as root holding only SETUID and SETGID

The runner (uid A) must start the Harness as a second uid (B) that can't read the runner's gateway token, and changing uid needs CAP_SETUID and CAP_SETGID. Docker gives a non-root container user no capabilities, so a container that starts as uid A can't do it. Run and Grilling containers therefore start as uid 0 with every capability dropped except SETUID and SETGID, under no-new-privileges. The entrypoint immediately drops to uid A, keeping those two as ambient capabilities, and the runner starts every Harness process as uid B with all capabilities and the bounding set cleared. No process does work as root, and uid B can't read uid A's environment or switch back.

## Considered Options

- **One uid for both:** simplest, but the Harness could read the token from /proc and impersonate the runner.
- **Separate runner and Harness containers:** a real boundary, but ACP runs over the Harness's stdio, and two containers per Run doubles start-up and admission costs.
- **Pass the token on stdin:** Docker's attach drops or prefixes stdin under load, so it isn't a reliable channel, and it doesn't stop a same-uid read anyway.

## Consequences

- The hardened template gains one field, `uidSplit`, used only for Run and Grilling containers; every other container still starts non-root with no capabilities.
- `run-base` has a runner user (uid 1001) besides the agent user (uid 1000), who owns /workspace.
