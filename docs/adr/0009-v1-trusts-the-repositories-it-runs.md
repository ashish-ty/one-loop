# v1 trusts the repositories it runs: runc by default, gVisor opt-in

A v1 Instance runs the company's own repositories, so it treats their code as trusted. Run containers use the default runc runtime with the hardened template (non-root, all capabilities dropped, `no-new-privileges`, no host mounts or socket). An admin may switch the whole Instance to gVisor for a stronger boundary. The risk we accept is a shared-kernel container escape. Hosting untrusted repositories, such as outside contributors' forks, would need gVisor everywhere or microVMs, and that is not a v1 promise.

## Consequences

- Secrets handling still assumes that a Harness may misbehave (Gated actions keep push credentials away from it). Trust in repositories is not trust in agents.
