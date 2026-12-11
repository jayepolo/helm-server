# helm-server

The backing services for Helm: Jay's task store and the MCP tools any Claude
session uses to read and change it. The dashboard (helm.pololabs.io) reads
from here. See `.planning/PROJECT.md` for what this is and the docs it follows.

## Endpoints

| Path | Auth | What |
|------|------|------|
| `GET /api/health` | none | `{"status":"ok","version":"1.0.N"}`; N is the CI run number |
| `POST /mcp` | Bearer token | MCP over streamable HTTP (stateless, JSON responses) |

## MCP tools

`list_tasks`, `get_task`, `add_task`, `update_task`, `complete_task`,
`reopen_task`, `drop_task`, `list_projects`, `add_project`.

Tasks are never deleted: `drop_task` closes one and `reopen_task` brings it
back. `update_task` needs the version from `get_task` or `list_tasks`, and is
refused if the task changed since. Every change is logged with the name of the
token that made it.

Add it to Claude Code:

```sh
claude mcp add --transport http helm https://helm-api.pololabs.io/mcp \
  --header "Authorization: Bearer $HELM_TOKEN"
```

## Tokens

`HELM_API_TOKENS` is `name:token[,name:token]`. The name is recorded as the
actor on every change. Each token is at least 32 characters:

```sh
openssl rand -hex 32
```

On Tanzu it lives in Infisical, never in Dokploy or the repo.

## Local development

Needs Node 22 and Postgres 17 (16 works locally).

```sh
npm install -g npm@11 && npm ci
createdb helm_dev && createdb helm_test
cp .env.example .env.local        # then set HELM_API_TOKENS
cp .env.test.example .env.test
npm run db:bootstrap && npm run db:migrate
npm run test:db                   # prepares helm_test
npm test && npm run lint && npm run typecheck
npm run dev                       # http://localhost:3200
```

A schema change goes in `src/db/schema/`, then `npm run db:generate`, and the
migration is committed with it. CI fails if the two disagree.

## Vault import (one time)

`scripts/import-vault.ts` reads every open `- [ ]` / `- [/]` line in the
vault's `tasks.md` files and adds it through the task service with
`source = obsidian`. It never writes to the vault, and a second run adds
nothing (each line's `source_ref` is its file plus a hash of its title).

```bash
npm run import:vault                                  # parse only
IMPORT_DATABASE_URL=... npm run import:vault          # dry run against a DB
IMPORT_DATABASE_URL=... npm run import:vault -- --apply
# add --since YYYY-MM-DD to take only tasks created (➕) since then;
# tasks with no ➕ date are still taken
```

`Projects/<Name>/` sets the project (created if missing); `[/]` tasks get the
`in-progress` tag; the created event records the file, line and original text.

## Database roles

- `helm_migrator` owns the database and runs migrations.
- `helm_app` is the running app: it can read, add and change rows, but cannot
  delete tasks or change the history in `task_events` (a trigger refuses it
  for every role).
- `helm_backup` (Tanzu only) reads everything for the pre-migration backup.

## CI/CD

The tanzu2 pattern, adapted from Seconded:

- PRs: migrations, schema-drift check, lint, typecheck, Vitest on the
  self-hosted `tanzu2` runner.
- Main: build and push `ghcr.io/jayepolo/helm-server:<sha>` and `:latest`,
  then redeploy staging through the Dokploy API and wait for `/api/health` to
  report the new version. Until the `STAGING_COMPOSE_ID` and
  `STAGING_HEALTH_URL` repository variables are set, it pushes the image and
  deploys nothing.
- Production: `gh workflow run promote.yml -f sha=<full-sha>` re-tags that
  image `:stable` and redeploys production (needs `PROD_COMPOSE_ID` and
  `PROD_HEALTH_URL`).

On boot the container pulls secrets from Infisical, backs up the database if
a migration is pending, migrates, then serves.
