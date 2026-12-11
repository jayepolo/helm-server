#!/bin/sh
# Runtime secret injection via Infisical, then back up, migrate and serve.
# The same pattern as Seconded and the other tanzu2 apps.
#
# Dokploy holds only the five Infisical connection values:
#   INFISICAL_API_URL, INFISICAL_PROJECT_ID, INFISICAL_ENV,
#   INFISICAL_CLIENT_ID, INFISICAL_CLIENT_SECRET
# Everything else (DATABASE_URL, MIGRATE_DATABASE_URL, HELM_API_TOKENS,
# PRE_MIGRATE_BACKUP_*) comes from Infisical at start and exists only inside
# this process tree.
#
# `infisical run` cannot authenticate by itself: log in first to mint the token.
set -e

INFISICAL_TOKEN="$(infisical login --method=universal-auth \
  --client-id="$INFISICAL_CLIENT_ID" \
  --client-secret="$INFISICAL_CLIENT_SECRET" \
  --domain="$INFISICAL_API_URL" \
  --plain --silent)"
export INFISICAL_TOKEN

# Migrations run inside the injected environment, because drizzle.config.ts
# reads MIGRATE_DATABASE_URL from it.
exec infisical run \
  --projectId="$INFISICAL_PROJECT_ID" \
  --env="$INFISICAL_ENV" \
  --domain="$INFISICAL_API_URL" \
  -- sh -c './pre-migrate-backup.sh && \
            echo "Running database migrations..." && \
            npx drizzle-kit migrate && \
            echo "Migrations complete. Starting server." && \
            exec node server.js'
