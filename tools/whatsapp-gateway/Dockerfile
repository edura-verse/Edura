# The free WhatsApp gateway (OpenWA-OTP + edura.patch) for the server. Third-party code with an
# unofficial WhatsApp client: it runs in its own container that only the API can reach
# (infra/aws/host/compose.yml). Build context is this folder:
#   docker build -t edura-whatsapp tools/whatsapp-gateway
FROM node:24-slim AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /edura
COPY setup.sh edura.patch ./
# The reviewed upstream commit, patched and built exactly as on a developer's machine.
RUN ./setup.sh /app
WORKDIR /app
RUN rm -rf node_modules \
  && pnpm install --prod --frozen-lockfile --ignore-workspace --ignore-scripts

FROM node:24-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/src src
COPY --from=build /app/dist dist
COPY edura-link.mjs ./
# The linked WhatsApp session and the gateway's settings. New volumes take this ownership, which
# the container needs: it runs without any capability.
RUN mkdir auth_info data && chown node:node auth_info data
USER node
CMD ["node", "src/index.js"]
