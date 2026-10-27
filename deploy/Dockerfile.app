# syntax=docker/dockerfile:1.7
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile && pnpm turbo run build --filter=@one-loop/app... --filter=@one-loop/web
RUN pnpm --filter @one-loop/app deploy --prod /out

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/one-loop/app
COPY --from=build /out ./
COPY --from=build /src/apps/web/dist /opt/one-loop/web
USER node
ENV NODE_ENV=production ONE_LOOP_CONFIG=/etc/one-loop/one-loop.yaml
HEALTHCHECK --interval=15s --timeout=3s CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/main.js"]
