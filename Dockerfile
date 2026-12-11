# syntax=docker/dockerfile:1

# ==============================================================================
# Stage 1: Builder — compile workspaces, bundle Vite client, prune devDeps
# ==============================================================================
FROM node:22-bookworm-slim AS builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy manifests first for Docker layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/server/package.json ./packages/server/package.json
COPY packages/client/package.json ./packages/client/package.json

RUN npm ci

# Copy workspace sources and build shared -> server -> client
COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
COPY packages/client ./packages/client

RUN rm -f packages/*/tsconfig.tsbuildinfo \
  && npm run build \
  && npm prune --omit=dev

# ==============================================================================
# Stage 2: Runtime — lean Node 22 image keeping compiled better-sqlite3 addon
# ==============================================================================
FROM node:22-bookworm-slim AS runtime

WORKDIR /app

RUN mkdir -p /data && chown -R node:node /app /data

COPY --chown=node:node --from=builder /app/package.json ./package.json
COPY --chown=node:node --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --chown=node:node --from=builder /app/packages/server/package.json ./packages/server/package.json
COPY --chown=node:node --from=builder /app/packages/client/package.json ./packages/client/package.json
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --chown=node:node --from=builder /app/packages/server/dist ./packages/server/dist
COPY --chown=node:node --from=builder /app/packages/client/dist ./packages/client/dist

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/openoutburst.db

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/server/dist/index.js"]
