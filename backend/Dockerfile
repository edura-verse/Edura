# Build context is the repository root: docker build -f backend/Dockerfile .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --filter @edura/backend...
COPY backend backend
RUN pnpm --filter @edura/backend build

FROM node:24-slim AS runtime
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --prod --filter @edura/backend...
COPY --from=build /app/backend/dist backend/dist
COPY database database
USER node
WORKDIR /app/backend
CMD ["node", "dist/main.js"]
