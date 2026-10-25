# Environments are Compose stacks one-loop runs, deployed from the Run's checkout

A shared Environment is a long-lived Docker Compose project that one-loop's launcher runs on the host. It has its own network and ports leased from the pool, and at most one Run holds it at a time. The admin points at a compose file in one of the Instance's Repositories; the rest of the definition lives in one-loop's DB. A deploy builds the compose services from commits taken straight out of the Run's checkout volume, so nothing has to be pushed to the git host first. We chose to run Environments ourselves, not to call out to a company's existing qa/uat, because one-loop can only check health, catch a lost deploy, repair it, and reset to Baseline if it owns the stack, and a Run can only join an Environment's network if that network is on the same host. We chose to deploy from the checkout because a repeating step may deploy once per Pass, and requiring a push (a second Gated action, maybe a second yes) every Pass would be slow and noisy. The cost is that Environments live on the one-loop host and share its capacity, and the host builds images from Run-supplied code. That is acceptable only because v1 trusts its repositories (ADR 0009).

## Considered Options

- **External target (command or webhook to existing infra):** fits companies that already have qa on Kubernetes or VMs, but one-loop can't repair what it doesn't run, and Runs can't reach it by network name.
- **Both, chosen per Environment:** most flexible, but it doubles the deploy, health and repair logic to spec and test in v1.
- **Deploy a pushed commit:** clearer provenance, but every deploying Pass needs a push first.
- **Prebuilt images only:** no builds on the host, but it needs a registry and CI integration in v1.

## Consequences

- External deploy targets are a later addition behind the same Deploy request and Lease model.
- Environment builds go through the launcher's hardened template and count against host capacity.
