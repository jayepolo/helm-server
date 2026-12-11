# helm-server

## What This Is

The backing services for Helm, Jay's personal command center. helm-server owns
Helm's one Postgres database and everything that writes to it: the task store
(moved off Obsidian), the MCP tools any Claude session uses to read and change
tasks, and later the project update feed, the collectors (calendar, mail,
weather, health) and the OAuth server for the claude.ai connector.

The dashboard, helm.pololabs.io (jayepolo/helm-dashboard), has no database. It
only reads helm-server.

Authoritative docs:
- Helm charter: vault `Projects/Helm/charter.md` (section "Helm apps")
- Helm server PRD: `.planning/PRD.md`
- Helm dashboard PRD: vault `Projects/Helm/dashboard-prd.md` (moves to helm-dashboard when that repo exists)

## Core Value

Any Claude session can read and change Jay's tasks, and nothing it does can
lose a task or its history.

## Constraints

- Stack and CI/CD follow Seconded and the tanzu2 operating procedure: Next.js
  16 route handlers, Drizzle + Postgres 17, Vitest, self-hosted tanzu2 runner,
  GHCR images, Dokploy API deploys, Infisical secrets, manual promote to prod.
- Single user (Jay). No tenancy.
- Tasks are never deleted. Every change is versioned and logged append-only.
- Role separation: helm_migrator owns the database and runs DDL; helm_app
  reads and writes rows only and cannot delete tasks or touch history.
- Deploying to Tanzu waits for Jay's yes.

## Decisions

| Date | Decision | Source |
|------|----------|--------|
| 2026-12-10 | Tasks DB is its own app; the dashboard only reads it | Jay |
| 2026-12-10 | One-time import of open Obsidian tasks | Jay |
| 2026-12-10 | Names: Helm; repos helm-server and helm-dashboard; helm-api.pololabs.io | Jay |
| 2026-12-10 | Google access reuses taxbot's Google Cloud project | Jay |
| 2026-12-11 | First PR: tasks + MCP tools behind static bearer tokens; OAuth next | Claude, from the PRD |
| 2026-12-11 | add_project tool added so tasks can be filed before the project feed exists | Claude |
| 2026-12-11 | Claude Code is the only client for now; OAuth for claude.ai/Duet (AUTH-01..08) deferred until Jay asks | Jay |
| 2026-12-11 | Vault import takes tasks created since 2026-09-12 plus undated ones; older open tasks stay in the vault | Jay |
