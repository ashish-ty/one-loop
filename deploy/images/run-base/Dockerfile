# run-base: what every Snapshot builds on, the git helper's image, and home of the runner.
# Build from the repository root: docker build -f deploy/images/run-base/Dockerfile .
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /src
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter "@one-loop/runner..." \
 && pnpm turbo run build --filter "@one-loop/runner..." \
 && pnpm --filter @one-loop/runner deploy --prod /out

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates jq curl tini util-linux \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 1001 --user-group --no-create-home --home-dir /opt/one-loop/runner-home runner \
 && mkdir -p /workspace /home/agent /opt/one-loop/runner-home /run/one-loop /var/lib/one-loop-runner \
 && chown node:node /workspace /home/agent \
 && chown runner:runner /opt/one-loop/runner-home /var/lib/one-loop-runner
# Pinned Harnesses, reached only through the generic ACP Adapter. A bump is its own PR (spec: Testing).
ARG CLAUDE_AGENT_ACP_VERSION=0.119.2
ARG OPENCODE_VERSION=1.19.0
# Pi speaks no ACP itself: pi-acp bridges it, starting `pi --mode rpc` through one-loop's wrapper (ADR 0035).
ARG PI_VERSION=1.5.2
ARG PI_ACP_VERSION=0.0.36
RUN npm install -g --no-fund --no-audit @agentclientprotocol/claude-agent-acp@${CLAUDE_AGENT_ACP_VERSION} opencode-ai@${OPENCODE_VERSION} \
    @earendil-works/pi-coding-agent@${PI_VERSION} pi-acp@${PI_ACP_VERSION} \
 && npm cache clean --force
# Claude Code runs under managed settings: repo hooks, permission rules and plugins can't load, and the
# only MCP server allowed is one-loop's own (ADR 0021).
COPY deploy/images/run-base/claude-code/managed-settings.json /etc/claude-code/
COPY --from=build /out /opt/one-loop/runner
COPY deploy/images/run-base/git-helper.sh deploy/images/run-base/runner-entry.sh /opt/one-loop/
# Root-owned, so the agent can't change how Pi is started or configured (ADR 0035).
COPY --chmod=755 deploy/images/run-base/pi/pi-one-loop /opt/one-loop/pi/
# uid 1000 (node) is the agent and owns /workspace; uid 1001 (runner) holds the gateway token.
USER node
WORKDIR /workspace
