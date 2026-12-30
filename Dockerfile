# syntax=docker/dockerfile:1
# Agent Switchboard — Next.js site + streamable-HTTP MCP server at /api/mcp.
# Used by Cloud Run and registries (e.g. Glama) to verify the server starts and
# answers MCP introspection. No env vars required: the catalog is compiled into
# generated/catalog.compiled.json at build time.

FROM node:22-slim AS base
WORKDIR /app

# 1. Install dependencies
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# 2. Build Next.js standalone production bundle + compiled catalog
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_APP_URL=https://agentswitchboard.dev
ARG NEXT_PUBLIC_CF_BEACON_TOKEN=""
ARG NEXT_PUBLIC_SENTRY_DSN=""
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_STANDALONE=1 \
    NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL} \
    NEXT_PUBLIC_CF_BEACON_TOKEN=${NEXT_PUBLIC_CF_BEACON_TOKEN} \
    NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN}
RUN npm run build

# 3. Minimal production runner (Node 22 slim, non-root, listens on $PORT)
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy standalone Next.js server, static assets, and runtime content files
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/assets/fonts ./assets/fonts
COPY --from=builder --chown=nextjs:nodejs /app/generated/catalog.compiled.json ./generated/catalog.compiled.json
COPY --from=builder --chown=nextjs:nodejs /app/CHANGELOG.md ./CHANGELOG.md
COPY --from=builder --chown=nextjs:nodejs /app/content/*.json ./content/

USER nextjs
EXPOSE 8080
CMD ["node", "server.js"]
