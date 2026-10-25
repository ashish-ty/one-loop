# No git credentials in the Run container: git runs in a one-shot helper

Cloning, the fetch before start steps, and Gated pushes run in a short-lived git helper container, started by a new launcher verb under the same hardened template. It mounts the Run's checkout and receives a git-host token for that one command only. It runs git with a clean config that ignores the checkout's `.git/config` and hooks, because the agent can write to both, and settings such as `core.fsmonitor`, `core.sshCommand` or hooks would otherwise run agent-chosen code next to the token. The Harness container never holds a git credential, so the agent can't fetch new remote refs mid-Run. We accept that limit.

## Considered Options

- **Runner does git as its own uid with a just-in-time token:** fewer containers, but it still runs git inside a repo the agent controls.
- **Read-only token in the Harness env:** lets the agent pull freely, but the token can be printed and reused.
