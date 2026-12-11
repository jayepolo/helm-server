# syntax=docker/dockerfile:1
# helm-server: a slim standalone Next.js image whose entrypoint pulls secrets
# from Infisical, backs up, migrates (as helm_migrator) and then serves.
# The same build as Seconded's, minus what helm-server doesn't use.

FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# The lockfile is written by npm 11; node:22-slim ships npm 10, whose `npm ci`
# mis-reads npm 11's nested optional dependencies.
RUN --mount=type=cache,target=/root/.npm npm install -g npm@11 && npm ci

FROM node:22-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build number for /api/health (see src/lib/app-version.ts). Empty for a
# local `docker build`, which then reports 1.0.dev.
ARG BUILD_NUMBER=""
ENV NEXT_PUBLIC_BUILD_NUMBER=$BUILD_NUMBER
# Every route is dynamic and env is parsed on first request, so the build
# needs no secrets and none are baked in.
RUN --mount=type=cache,target=/app/.next/cache npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
# Standalone server.js binds to $HOSTNAME; Docker sets it to the container id.
ENV HOSTNAME=0.0.0.0

# Postgres 17 client for the pre-migration backup. Debian's own is 15, which
# refuses to dump a 17 server.
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates postgresql-common && \
    /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y && \
    apt-get install -y --no-install-recommends postgresql-client-17 && \
    rm -rf /var/lib/apt/lists/* && \
    pg_dump --version

# Infisical CLI from a pinned GitHub release (its package repo was retired
# and silently broke builds elsewhere). ca-certificates stays: the entrypoint
# calls secrets.pololabs.io over HTTPS at start.
ARG INFISICAL_VERSION=0.43.132
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates && \
    curl -fsSL "https://github.com/Infisical/cli/releases/download/v${INFISICAL_VERSION}/cli_${INFISICAL_VERSION}_linux_amd64.tar.gz" \
        -o /tmp/infisical.tar.gz && \
    mkdir -p /tmp/infisical && \
    tar -xzf /tmp/infisical.tar.gz -C /tmp/infisical && \
    find /tmp/infisical -type f -name infisical -exec mv {} /usr/local/bin/infisical \; && \
    chmod +x /usr/local/bin/infisical && \
    rm -rf /tmp/infisical /tmp/infisical.tar.gz /var/lib/apt/lists/* && \
    infisical --version

# After the slow layers: it changes every build. promote.yml reads it from
# the image config to know which version production must serve.
ARG BUILD_NUMBER=""
ENV NEXT_PUBLIC_BUILD_NUMBER=$BUILD_NUMBER

# Full node_modules first (drizzle-kit is a devDependency the standalone
# tracer never includes), then the standalone output on top.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/src/db/migrations ./src/db/migrations
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY scripts/entrypoint.sh ./entrypoint.sh
COPY scripts/pre-migrate-backup.sh ./pre-migrate-backup.sh
RUN chmod +x ./entrypoint.sh ./pre-migrate-backup.sh

EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --retries=5 CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["./entrypoint.sh"]
