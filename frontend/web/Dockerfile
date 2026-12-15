# Build context is the repository root: docker build -f frontend/web/Dockerfile .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY frontend/web/package.json frontend/web/
COPY ads/package.json ads/
RUN pnpm install --frozen-lockfile --filter @edura/web...
COPY frontend/web frontend/web
COPY ads ads
# next.config.ts bakes the /api rewrite target into the build, so the API address is fixed here.
ARG API_ORIGIN=http://127.0.0.1:4000
ENV API_ORIGIN=$API_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @edura/web build

FROM node:24-slim AS runtime
WORKDIR /app
ARG API_ORIGIN=http://127.0.0.1:4000
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 API_ORIGIN=$API_ORIGIN HOSTNAME=0.0.0.0 PORT=8080
COPY --from=build /app/frontend/web/.next/standalone ./
COPY --from=build /app/frontend/web/.next/static frontend/web/.next/static
# Standalone output leaves public/ out: sounds, certificate templates, meet-tick.js.
COPY --from=build /app/frontend/web/public frontend/web/public
USER node
EXPOSE 8080
CMD ["node", "frontend/web/server.js"]
