# Run containers have open egress; web access is a tools rule

Run, Service, Grilling and Snapshot build containers can reach the internet. one-loop adds no egress proxy or allow list in v1. A Loop's or a Run's "web access" only allows or denies the Harness's own web fetch and search tools, through the tools rule. An Admin can turn those tools off for the whole Instance, which overrides any Loop. We chose this because v1 trusts the repositories it runs (ADR 0009), start steps and setup steps routinely need package registries, and an egress proxy would be a new component and a new way for setups to fail.

## Considered Options

- **Deny by default, with an Admin allow list enforced by an egress proxy:** the strongest limit on what an agent can send out, but a new always-on component, and every unlisted registry or mirror becomes a failed setup.
- **An internet on/off switch per Workspace:** simple, but "off" breaks most setups, so few would use it.

## Consequences

- Denying web tools doesn't stop the agent's shell commands from reaching the network (`curl`). "Web access: no" limits the agent's research tools, not the network. The UI says so.
- Secrets handling still assumes the agent may send out whatever it can read. Run secrets are visible to it (ADR 0019, ADR 0020 keep the rest out of its reach).
