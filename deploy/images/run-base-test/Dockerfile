# syntax=docker/dockerfile:1.7
# TEST-ONLY: run-base plus the scripted fake agent. Production images never contain it,
# so the fake Harness can't be selected there. Build from the repository root.
ARG RUN_BASE=one-loop/run-base:test-base
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /src
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter "@one-loop/fake-agent..." \
 && pnpm turbo run build --filter "@one-loop/fake-agent..." \
 && pnpm --filter @one-loop/fake-agent deploy --prod /out

FROM ${RUN_BASE}
COPY --from=build /out /opt/one-loop/fake-agent
ENV ONE_LOOP_ALLOW_FAKE=1
