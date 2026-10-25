# Launching per-Run containers from a Dockerized one-loop

Research for issue #5. Terms follow `GLOSSARY.md`: **Run**, **Workspace**, **Environment**, **Instance**, **Harness**.

**Question.** one-loop runs in Docker and has to start one container per Run on the same host. Each Run container needs CPU and memory limits and ports from a configured pool, and can reach long-lived shared Environments. Which way of reaching the Docker engine should we use, and what do security, limits, ports, networking, image caching and cleanup look like?

## TL;DR

- **Use the host's Docker engine. Don't nest one.** Only one small one-loop **launcher** component holds the socket, either directly or through a socket proxy. Run containers never get the socket. Coder and OpenHands both work this way.
- **A socket proxy is not enough on its own.** Tecnativa's proxy allow-lists by API *path prefix*. Once `CONTAINERS` and `POST` are allowed, the caller can create any container, including a privileged one with `/` bind-mounted. That is root on the host. The real safeguard is that the launcher builds every create request from a fixed, hardened template and only lets a Workspace change a few validated fields.
- **Harden each Run container the way OpenHands does.** Use a non-root user, `--cap-drop ALL`, `no-new-privileges`, `--memory`/`--cpus`/`--pids-limit`, ports bound to loopback, an owner label, and no socket. If a Workspace needs a stronger boundary, register gVisor (`runsc`) as an optional runtime.
- **Reject Docker-in-Docker** because it needs `--privileged`. **Sysbox** is a good opt-in runtime for Workspaces whose Runs must run Docker themselves. **Rootless Docker** is a reasonable install option, but resource limits then need cgroup v2.
- **Isolate networks.** Give each Run its own bridge network, and each Environment its own network. While a Run holds an Environment's queue lease, connect the Run to that Environment's network, and disconnect it when the lease ends.
- **The database owns ports and cleanup.** Lease host ports from the configured pool in the DB, not by probing for a free port. Label everything with the Instance and Run ID, and reconcile on startup and on a timer.

## 1. Ways to reach a container engine

| Option | How it works | What a compromised **Run** can reach | What a compromised **one-loop** can reach | Notes |
|---|---|---|---|---|
| **Mount host socket** (`-v /var/run/docker.sock`) | The one-loop container talks to the host `dockerd` | Nothing more, as long as the Run never gets the socket | Root on the host. "The `docker` group grants root-level privileges" [1]. "Only trusted users should be allowed to control your Docker daemon" [2] | Coder's documented install [3]. OpenHands uses the host `docker` CLI [8][9] |
| **Socket proxy with allow-list** (Tecnativa) | HAProxy in front of the socket. Disallowed API sections return 403. `POST` is off by default, which makes the API read-only [4] | Same as above | Still root on the host once `CONTAINERS` and `POST` are on, because filtering is by path and the create body is not inspected [4] | Stops `exec`, `build`, `swarm` and similar. It does not stop a privileged create. The proxy itself runs `--privileged` [4] |
| **Docker-in-Docker** (`docker:dind`) | A second daemon inside a container | Depends on the setup | `--privileged` "provides full access to the host environment". Even the rootless DinD variant needs `--privileged` [5] | The image docs say it is "generally not recommended" and point to Petazzoni's post [5]. The image cache is separate from the host and lost with the container |
| **Sysbox** (`--runtime=sysbox-runc`) | A runc fork with user namespaces on every container and a virtualised `/proc` and `/sys`. It runs Docker inside containers without `--privileged` [6] | Root inside the container is not root on the host [6] | n/a (it is a runtime, not an access path) | Docker acquired Nestybox in 2022. Sysbox is community software, "not officially supported by Docker", with best-effort support [6] |
| **Rootless Docker** | Both the daemon and the containers run in a user namespace [7] | Lower: a daemon escape lands as an unprivileged user | Only that user's account, not host root | Limits work only on cgroup v2 and systemd; on v1 `--cpus`, `--memory` and `--pids-limit` are *ignored*. Networking through slirp4netns or pasta is "Slow" [7b] |

**Conclusion.** For v1 on-prem, the host engine accessed through a narrow launcher gives the best mix of simplicity, a shared image cache, and native networking. The risk sits in the launcher's create-template code, so that code must be small, tested, and reviewed.

## 2. What similar tools do

- **Coder.** The Docker install mounts `/var/run/docker.sock` and adds the host `docker` group with `--group-add` [3]. Its Docker template creates one container per running workspace (`count = start_count`) with a persistent per-workspace home volume. It labels containers and volumes with `coder.owner`, `coder.workspace_id` and similar keys "to help track orphaned resources". The example template sets **no** CPU or memory limits [10].
- **OpenHands (software-agent-sdk).** It runs one "hardened agent-server container per conversation" through the host `docker` CLI with: `--rm --user uid:gid --cap-drop ALL --security-opt no-new-privileges --ulimit core=0 --label ai.openhands.runtime-owner=<owner> -p 127.0.0.1::8000`, plus optional `--memory`, `--cpus` and `--pids-limit` from config. Stale containers are found by label and removed with `docker rm -f` [9]. The simpler `DockerWorkspace` picks a random free port in 30000–39999 by trying to bind it, then publishes on `127.0.0.1` [8]. That bind test races with other launches, so one-loop should lease ports in the DB instead. With host networking, "only one sandbox can run at a time" [11].
- **Dev Containers.** The `docker-outside-of-docker` feature forwards the host socket into the container at `/var/run/docker-host.sock`. As a result, bind-mount paths must be *host* paths. The docs point users to `docker-in-docker` if that is a problem [12].
- **Gitpod.** Gitpod ran workspaces on Kubernetes for six years. It needed a complex stack (user namespaces, shiftfs, masked `/proc`, seccomp notify, a runc facade for Docker) to give users root safely, and fought noisy-neighbour CPU and IO problems before moving to Gitpod Flex [13]. Gitpod is now Ona and Classic has been sunset [14]. The lesson: nested root and noisy neighbours are the hard parts, and plain cgroup limits are not the whole story.

## 3. Recommended design

### 3.1 Launcher boundary
- A **launcher** module, or a sidecar on its own Docker network, is the only part of one-loop that can reach the engine socket. The web, API and Harness-adapter code ask the launcher for "start Run X with Workspace Y". They never send raw Docker API calls.
- The launcher builds `ContainerCreate` from a fixed template. Engine API fields: `HostConfig.Memory`, `MemorySwap`, `NanoCpus`, `PidsLimit`, `PortBindings`, `CapDrop`, `SecurityOpt`, `ReadonlyRootfs`, `StorageOpt`, `NetworkMode`, `Privileged` [15].
- The launcher always sets `Privileged=false`, `CapDrop=["ALL"]` and `no-new-privileges`, uses a non-root user, mounts no host paths other than one-loop-managed volumes, and never mounts the socket.
- A Tecnativa-style proxy in front of the launcher is optional defence in depth. It narrows the reachable API surface (no `EXEC`, `BUILD` or `SWARM` unless needed) but does not replace the template [4].
- Optional per-Workspace runtimes: `runsc` (gVisor) for stronger isolation [16], and `sysbox-runc` for Runs that need Docker inside [6].

### 3.2 What a compromised agent inside a Run can reach
With the hardened template, the agent can reach its own filesystem and volumes, the networks it is connected to (its own, plus any Environment it currently holds), outbound internet unless the network is `--internal`, and the shared host kernel. It cannot reach the Docker socket, other Runs' networks, or one-loop's control-plane network. Secrets passed into the Run should be scoped to that Run.

### 3.3 CPU and memory limits
- The Workspace's CPU and memory settings map to `--cpus` and `--memory`. Set `--memory-swap` equal to `--memory`, which means no swap [17]. Always set `--pids-limit`.
- When a Run runs out of memory, the kernel kills processes inside its container. Docker keeps the daemon less likely to be killed [17]. The launcher should read `State.OOMKilled` and report it to the Run.
- Disk quotas with `--storage-opt size=` work only on btrfs, zfs, or overlay2 on **xfs with `pquota`** [18]. Document this as a host requirement, or fall back to monitoring disk use.
- Admission control: the launcher should refuse or queue a Run when the sum of reserved CPU and memory would exceed what the Instance is configured to allow. Docker does not enforce this across containers.

### 3.4 Port pool
- A `port_leases(port, run_id, leased_at)` table covers the configured range. Leasing happens in one transaction, then the launcher passes an explicit `HostPort` in `PortBindings`. Bind to `127.0.0.1`, or to a configured interface, rather than `0.0.0.0` [8][9].
- Release the lease when the container is removed. On startup, rebuild leases from the published ports of labelled containers.

### 3.5 Networking between Runs and Environments
- **Per Run:** a user-defined bridge `ol-run-<id>`. Containers on different user-defined networks cannot reach each other by default [19]. Use `--internal` for Runs that must have no outbound access. Internal networks have no default route, although the host can still reach their containers [20].
- **Per Environment:** a long-lived network `ol-env-<name>`. User-defined bridges resolve container names through DNS [19]. When a Run takes the Environment's queue lease, `docker network connect` the Run container to it, because a container on several networks can reach all of them [19]. Disconnect when the lease is released. The network then enforces the queue's exclusive access.
- Run containers never join one-loop's own network. They call one-loop back through a dedicated published endpoint with a Run-scoped token.

### 3.6 Image caching and Workspace snapshots
- Build one image per Workspace definition, tagged `one-loop/workspace:<hash-of-definition>` and labelled with the Instance. All Runs share the host's image cache, which is the main advantage over DinD [5].
- Keep a per-Workspace **named volume** holding a git mirror or bare clone, refreshed by the launcher. Each Run gets its own fresh checkout on a per-Run volume, so Runs start fast without sharing a writable tree. Coder keeps persistent volumes per workspace in a similar way [10].
- `docker commit` can snapshot a prepared container, but it excludes volumes. Prefer rebuilding from the Workspace definition so results can be reproduced.

### 3.7 Cleanup
- Label every container, network and volume with `one-loop.instance=<id>`, `one-loop.run=<id>` and `one-loop.kind=run|env|workspace-cache`. This follows the Coder and OpenHands label patterns [9][10].
- Don't use `--rm` for Run containers. Collect the exit code, `OOMKilled` and logs first, then remove the container explicitly.
- Run a reconcile loop on startup and every few minutes. List containers by `label=one-loop.instance=<id>`, compare them with Run states in the DB, and remove orphans and their networks and volumes. That is what OpenHands does on startup [9]. A backstop: `docker container prune --filter label=one-loop.instance=<id> --filter until=24h` [21].

## 4. Trade-offs and open points
- The host socket gives root on the host to whoever controls the launcher. Accept this for v1 on-prem. Reduce it with a small launcher, an optional proxy, an optional rootless install [7], and a security review of the template code.
- Containers share the host kernel. If Instances run untrusted repositories, offer gVisor per Workspace [16]. MicroVMs are out of scope for v1.
- Sysbox is the only option here that safely supports Runs needing Docker inside, but its support is community-only [6].
- On cgroup v1 hosts, rootless installs silently ignore limits [7b]. The installer should check for cgroup v2.
- Cloud (v2) can keep the same launcher API backed by Kubernetes or VMs. Gitpod's experience shows the effort that path takes [13].

## Sources
1. Docker, Linux post-install, "Manage Docker as a non-root user": https://docs.docker.com/engine/install/linux-postinstall/
2. Docker security, "Docker daemon attack surface": https://docs.docker.com/engine/security/
3. Coder, Install with Docker: https://coder.com/docs/install/docker
4. Tecnativa docker-socket-proxy README: https://github.com/Tecnativa/docker-socket-proxy
5. Docker Official Image `docker` (dind): https://hub.docker.com/_/docker and https://jpetazzo.github.io/2015/09/03/do-not-use-docker-in-docker-for-ci/
6. Sysbox README: https://github.com/nestybox/sysbox
7. Docker rootless mode: https://docs.docker.com/engine/security/rootless/
7b. Docker rootless troubleshooting (cgroup v2, network drivers): https://docs.docker.com/engine/security/rootless/troubleshoot/
8. OpenHands SDK `DockerWorkspace`: https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-workspace/openhands/workspace/docker/workspace.py
9. OpenHands agent-server per-conversation registry: https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-agent-server/openhands/agent_server/docker_runtime/registry.py
10. Coder Docker template: https://github.com/coder/coder/blob/main/examples/templates/docker/main.tf
11. OpenHands Docker sandbox docs: https://docs.openhands.dev/usage/runtimes/docker
12. Dev Containers `docker-outside-of-docker` feature: https://github.com/devcontainers/features/tree/main/src/docker-outside-of-docker
13. Gitpod/Ona, "We're leaving Kubernetes": https://ona.com/stories/we-are-leaving-kubernetes
14. gitpod-io/gitpod README: https://github.com/gitpod-io/gitpod
15. Docker Engine API v1.47 spec (HostConfig): https://docs.docker.com/reference/api/engine/version/v1.47.yaml
16. gVisor Docker quick start: https://gvisor.dev/docs/user_guide/quick_start/docker/
17. Docker resource constraints: https://docs.docker.com/engine/containers/resource_constraints/
18. `docker container run` reference (`--storage-opt`, `--pids-limit`): https://docs.docker.com/reference/cli/docker/container/run/
19. Docker bridge network driver: https://docs.docker.com/engine/network/drivers/bridge/
20. `docker network create` (`--internal`): https://docs.docker.com/reference/cli/docker/network/create/
21. `docker container prune` filters: https://docs.docker.com/reference/cli/docker/container/prune/
