# Build context is the repository root: docker build -f backend/Dockerfile .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --filter @edura/backend...
COPY backend backend
RUN pnpm --filter @edura/backend build
# Face check-in models (YuNet + SFace, checksums pinned in the script).
RUN node backend/scripts/fetch-face-models.mjs

FROM node:24-slim AS runtime
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --prod --filter @edura/backend...
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/backend/models backend/models
COPY database database
USER node
WORKDIR /app/backend
CMD ["node", "dist/main.js"]
