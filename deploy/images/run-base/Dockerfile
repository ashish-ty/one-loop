# syntax=docker/dockerfile:1.7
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
 && mkdir -p /workspace /home/agent /opt/one-loop/runner-home /run/one-loop \
 && chown node:node /workspace /home/agent \
 && chown runner:runner /opt/one-loop/runner-home
COPY --from=build /out /opt/one-loop/runner
COPY deploy/images/run-base/git-helper.sh deploy/images/run-base/runner-entry.sh /opt/one-loop/
# uid 1000 (node) is the agent and owns /workspace; uid 1001 (runner) holds the gateway token.
USER node
WORKDIR /workspace
