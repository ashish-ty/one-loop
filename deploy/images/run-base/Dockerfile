# run-base: what every Snapshot builds on, and the git helper's image.
# The runner and the pinned Harnesses are added by their slices.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates jq curl tini \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /workspace /opt/one-loop \
 && chown node:node /workspace
COPY git-helper.sh /opt/one-loop/git-helper.sh
# uid 1000 (node) owns /workspace, so a fresh checkout volume mounted there is writable by it.
USER node
WORKDIR /workspace
