# Step commands run without the runner's env, and start steps get Setup secrets as files only

Start steps and Proof commands run in the Run container through `docker exec` as the agent's uid, and an exec inherits the container's env, which holds the runner's gateway token. Any process a step leaves running (a dev server, a watcher) keeps that env, and the agent can read it from /proc because it shares the uid. So every step command starts under `env -u` for the runner's own variables, and start steps get Setup secrets as tmpfs files only, deleted when the steps finish, never as env. Setup steps keep the env as well: they run in the Snapshot build container, where there is no agent and no process outlives the build.

## Considered Options

- **Run start steps as a third uid:** a real boundary, but files they create in /workspace (node_modules, build output) would not be the agent's to change.
- **Unset the variables inside the script:** a process's /proc environ shows the env it started with, so bash itself would still show them while the steps run.

## Consequences

- A start step that needs a Setup secret reads `/run/one-loop/secrets/NAME`. Proving uses the same rule, so a Workspace that proves good behaves the same in a Run.
- A process a start step leaves running that read a Setup secret into memory still holds it; the agent shares its uid. The Secrets panel says Setup secrets reach start steps, so builders don't hand such a process anything they need kept from the agent.
