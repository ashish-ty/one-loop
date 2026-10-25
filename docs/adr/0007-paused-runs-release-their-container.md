# A paused Run gives up its container and its share of the host

When a Run pauses for the Inbox, one-loop stops its container and its Services and releases the CPU and memory reserved for them. The Run's volumes stay: its checkout, its Harness session state, and its Services' data. Resuming sends the Run back through admission, so it may wait in the Run queue. We chose this because approvals and answers can take days, and paused Runs holding reservations would block the host for everyone. The cost is that a running process, such as a dev server or a watch build, doesn't survive a pause, and resume isn't instant on a busy host. This relies on ADR 0004's required session resume.

## Considered Options

- **Keep paused Runs running:** resume is instant, but a few slow approvals fill the host.
- **Keep for a grace period, then stop:** fast for quick answers, but it adds another state to reason about and explain.
