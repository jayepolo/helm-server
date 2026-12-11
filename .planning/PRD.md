# Helm server PRD

Dec 11, 2026 · @Jay Polo

helm-server is Helm's back end on Tanzu, at helm-api.pololabs.io, in the private repo jayepolo/helm-server. v1 holds Jay's tasks and project updates, gives every Claude Code session and Claude chat one MCP endpoint to read and change them, and runs the collectors that feed the dashboard. The Helm charter (vault: `Projects/Helm/charter.md`) covers why and the standards, and the Helm dashboard PRD (vault: `Projects/Helm/dashboard-prd.md`) covers the screen that reads it.

## Who calls it

There is one person, Jay, and four kinds of caller, each with its own way in.

- **Claude Code sessions** on his Mac, through the MCP endpoint, signed in once with OAuth through a local browser redirect.
- **Claude chats** in claude.ai and Claude Duet, through a custom connector on the same MCP endpoint, signed in with OAuth.
- **The Claude Code hook** in jayepolo/helm, which posts a short update when a session ends, with its own token.
- **The dashboard**, which reads one screen endpoint with a read-only token.

No one else signs in. There are no accounts, roles or sharing in v1.

## Tasks

Tasks are the first thing helm-server owns. Every Claude session reads and changes the same list, and every change is logged, so nothing is lost and anything can be undone.

| ID | Requirement |
| --- | --- |
| TASK-01 | A task has a title, optional notes, a status (open, done or dropped), an optional due date, a priority (high, normal or low), an optional project and tags. |
| TASK-02 | Every create, edit, complete, reopen and drop writes a row to an append-only task log with who did it (which Claude session or client) and what changed. |
| TASK-03 | Nothing deletes a task. Dropping one hides it from open lists and can be undone by reopening it. |
| TASK-04 | Lists filter by status, project, tag, due before a date and words in the title or notes, and sort by due date, then priority. |
| TASK-05 | An edit that names an older version than the one stored is refused with the current version, so two sessions can't overwrite each other. |
| TASK-06 | A task can link to where it came from: a repo and PR, a meeting, a mail thread id or the vault line it was imported from. |

The MCP endpoint offers these tools for tasks, each with a zod-checked input and a short plain-text result that Claude can read back to Jay:

| Tool | What it does |
| --- | --- |
| `list_tasks` | Open tasks by default, with the filters in TASK-04 |
| `get_task` | One task with its notes, links and recent log |
| `add_task` | Creates a task; returns its id and a one-line summary |
| `update_task` | Changes title, notes, due date, priority, project or tags |
| `complete_task` | Marks a task done, with an optional closing note |
| `reopen_task` | Puts a done or dropped task back to open |
| `drop_task` | Marks a task dropped, with a reason |

## Moving tasks in from the vault

The live vault is only on the Mac, so the one-time copy runs there, from a script in jayepolo/helm. Jay runs it himself, once, after helm-server is on prod.

| ID | Requirement |
| --- | --- |
| IMPORT-01 | The script reads every open checkbox line in the vault's tasks.md files and keeps its text, due date, priority and tags where the line has them. |
| IMPORT-02 | A file under `Projects/<Name>/` sets the task's project; `Me/tasks.md` leaves it without one. |
| IMPORT-03 | A dry run comes first and prints how many tasks it found in each file, and anything it couldn't read, without writing. |
| IMPORT-04 | Each imported task keeps the file and line it came from, so running the script again adds nothing twice. |
| IMPORT-05 | The script changes nothing in the vault. Jay decides when to stop using the vault's task files. |

## Projects and the update feed

Project updates come in as work happens and feed the dashboard's Projects panel and the morning summary. These requirements moved here from the dashboard PRD.

| ID | Requirement |
| --- | --- |
| PROJ-01 | A project has a slug, a name, a status (on track, at risk or blocked), an optional repo and the time of its last update. |
| PROJ-02 | An update has a project, a source, a kind (progress, decision, blocked, shipped or note), one line of text, an optional branch and an optional new status. |
| PROJ-03 | Each update carries a client id, so a retried push is stored once. |
| PROJ-04 | Requests over 64 KB or 60 a minute per caller are refused with a clear error. |
| HOOK-01 | A Claude Code hook in jayepolo/helm posts a short update when a session ends: the project (from the repo name), what changed in one line, and the branch. |
| HOOK-02 | The hook gives up after 3 s and never blocks or slows Claude Code. It sits beside the existing hooks in jayepolo/helm and changes none of them. |
| HOOK-03 | jayepolo/helm's Claude Code settings add helm-server's MCP endpoint, so every session on the Mac has the task tools. Jay installs both himself through install.sh. |
| GH-01 | A collector reads his GitHub pull requests and Actions runs every 5 minutes with a read-only token, and shows them on each project. |
| SUMM-01 | `get_today` (MCP) returns today's picture as a short plain-text summary: calendar, weather, tasks due, projects that changed and anything failing. |
| SUMM-02 | A Claude Duet routine calls `get_today` through the connector each morning and posts the result in the personal-dashboard channel. The routine is set up from the chat, not from the app. |

The MCP endpoint also offers `list_projects`, `post_project_update` and `set_project_status`, which write the same way the hook does.

## Collectors

Collectors run inside helm-server on a schedule and keep the dashboard's data in one place, so the screen never waits on an outside service. Each one records when it last succeeded and its last error, and a failing collector never stops the others.

| ID | Requirement |
| --- | --- |
| CAL-01 | Every 5 minutes, reads today's and tomorrow's events from all his Google calendars, with read-only access through taxbot's Google Cloud project. |
| MAIL-01 | Every 5 minutes, reads his unread count and up to 5 threads waiting on his reply: sender, subject, date and thread id only, never the body. |
| WX-01 | Every 5 minutes, reads current conditions from his Ambient Weather stations in Warwick and Huntsville through the Ambient Weather API, with his keys from Infisical. |
| WX-02 | Every 10 minutes, reads the neighbor's public Ambient Weather station in downtown Weld from the public data that shared stations publish, with no key. |
| WX-03 | Every hour, reads today's high, low and rain chance for all three places from the National Weather Service. |
| HLTH-01 | Every 2 minutes, reads each healthchecks.io check and each Tanzu app's staging and prod `/api/health` version. |
| SCREEN-01 | `GET /api/v1/screen` returns what the dashboard shows, every panel with its freshness, in one response under 50 KB. |

## Sign-in and access

claude.ai calls a custom connector from Anthropic's servers, so the connector's paths can't sit behind Cloudflare Access. helm-server therefore runs its own small OAuth sign-in, as Claude's connector docs require, and puts Jay's own sign-in step behind Cloudflare Access.

| ID | Requirement |
| --- | --- |
| AUTH-01 | helm-server is its own OAuth 2.1 authorization server, with dynamic client registration and PKCE (S256), and publishes both discovery documents under `/.well-known/`. |
| AUTH-02 | The protected resource metadata names `https://helm-api.pololabs.io/mcp` exactly, and a call without a valid token gets 401 with a `WWW-Authenticate` header that points to it. |
| AUTH-03 | The only allowed redirect addresses are claude.ai's connector callback and local loopback addresses for Claude Code. |
| AUTH-04 | `/oauth/authorize` sits behind Cloudflare Access with Jay's email on the allow-list. helm-server checks the Access token, then shows one consent screen naming the client. |
| AUTH-05 | The MCP, token, registration and discovery paths skip Cloudflare Access. Each answers within the time Claude's docs allow: 10 s, and 30 s for a token refresh. |
| AUTH-06 | Access tokens last an hour; refresh tokens last 30 days and change on each use. Every token is stored only as a hash and can be revoked on its own. |
| AUTH-07 | The hook and the dashboard each use their own long-lived token from Infisical; the dashboard's token can only read. |
| AUTH-08 | A short page behind Cloudflare Access lists the signed-in clients and tokens, with a revoke button on each. |

## API

Nine paths cover v1. Everything a Claude session does goes through `/mcp`; the REST paths are only for the hook, the dashboard and the deploy checks.

| Method and path | Who calls it | Auth |
| --- | --- | --- |
| `GET /.well-known/oauth-protected-resource` | claude.ai, Claude Code | None |
| `GET /.well-known/oauth-authorization-server` | claude.ai, Claude Code | None |
| `POST /oauth/register` | claude.ai, Claude Code | None, rate-limited |
| `GET /oauth/authorize` | Jay's browser | Cloudflare Access, then consent |
| `POST /oauth/token` | claude.ai, Claude Code | PKCE code or refresh token |
| `POST /mcp` | Claude chats, Claude Code | OAuth access token |
| `POST /api/v1/events` | Claude Code hook | Hook token |
| `GET /api/v1/screen` | Dashboard server | Read-only token |
| `GET /api/health` | CI deploy step, healthchecks.io | None (version and status only) |

An update from the Claude Code hook looks like this:

```json
{
  "events": [
    {
      "id": "cc-2026-12-10T21:14:03Z-seconded",
      "project": "seconded",
      "source": "claude-code",
      "kind": "progress",
      "text": "Added the migration test step to CI; PR open as draft",
      "branch": "feat/migration-test",
      "status": "on_track"
    }
  ]
}
```

## Data model

One Postgres 17 database in helm-server's compose, defined with Drizzle. It is Helm's only database, so it is the one in the backup manifest.

| Table | What it holds | Main columns |
| --- | --- | --- |
| `tasks` | One row per task | id, title, notes, status, due\_on, priority, project\_slug, tags, source\_ref, version, created\_at, updated\_at, completed\_at |
| `task_events` | Append-only log of every task change | id, task\_id, kind, actor, changes (jsonb), at |
| `projects` | One row per project he tracks | slug, name, status, repo, last\_update\_at, archived |
| `project_events` | Every update pushed or collected | id (client id), project\_slug, source, kind, text, status, branch, created\_at |
| `items` | Calendar events, mail threads, weather and health, replaced on each collector run | id, panel, source\_id, title, starts\_at, meta (jsonb) |
| `sources` | Each collector and caller, and how fresh it is | name, expected\_every, last\_ok\_at, last\_error, last\_error\_at |
| `oauth_clients` | Clients that registered for sign-in | client\_id, name, redirect\_uris, created\_at, revoked\_at |
| `tokens` | Hashes of OAuth, hook and dashboard tokens | id, client\_id, kind, token\_hash, scope, expires\_at, revoked\_at |
| `summaries` | Each morning's summary, kept for 30 days | date, json, text |

`items` stays one table on purpose: each collector clears and rewrites its own rows, so a new panel needs a collector and a dashboard component, not a migration. Tasks get their own tables because they are written by people and Claude, not replaced by a collector.

## Platform and quality

helm-server ships and runs the way tanzu2 documents for every app, with Umami and Seconded as the models.

| ID | Requirement |
| --- | --- |
| OPS-01 | Stack: Next.js 16 route handlers, TypeScript, zod 4, Drizzle ORM with drizzle-kit, pg, the official MCP TypeScript SDK over streamable HTTP, Node 22, npm 11, Postgres 17. |
| OPS-02 | Collectors run in a worker container from the same image, in the same compose, so a slow collector never slows the API. |
| OPS-03 | CI on the self-hosted tanzu2 runner runs tests (Vitest), lint, typecheck and a migration test on every draft PR, builds the image when the PR is ready, and auto-merges on green. No pushes to main. |
| OPS-04 | Merge builds `ghcr.io/jayepolo/helm-server:main-<sha>` and `:latest`, redeploys staging through the Dokploy API and waits for `/api/health` to show `1.0.<run_number>`. |
| OPS-05 | `promote.yml` re-tags `:stable` for prod with no rebuild, and rollback promotes an older sha. |
| OPS-06 | Compose files live in tanzu2 as `apps/helm-server/compose.staging.yml` and `compose.prod.yml`, with Traefik labels, `pull_policy: always`, pinned names and `dokploy-network`. |
| OPS-07 | Migrations run on boot as check, back up, migrate, start, and use expand then contract. |
| OPS-08 | The prod database has one entry in the tanzu2 backup manifest with a healthchecks.io check. |
| OPS-09 | Every secret comes from Infisical (dev, staging, prod) through the entrypoint wrapper; Dokploy holds only the five INFISICAL\_\* values. Google tokens are written by the app the taxbot way. |
| OPS-10 | Values that differ by environment are read at runtime, never baked into the image. |
| PERF-01 | The API and worker together run in under 400 MB of memory, since the VPS has 2 vCPU. |
| PERF-02 | `list_tasks` and `/api/v1/screen` answer in under 300 ms on the VPS. |

## Acceptance checks

v1 is done when every check below passes on prod.

- [ ] Jay adds helm-server as a custom connector in claude.ai, signs in through Cloudflare Access and the consent screen, and a chat lists his open tasks.
- [ ] A Claude Code session on the Mac adds a task, and a second session sees it with `list_tasks`.
- [ ] Completing a task through MCP writes a log row and shows on the dashboard within 60 s.
- [ ] Two sessions editing the same task at once: the second edit is refused with the current version, and nothing is lost.
- [ ] The import's dry run matches the vault's count of open tasks; the real run imports each once; a second run adds none.
- [ ] A call to `/mcp` with no token, or a revoked one, gets 401 with the resource metadata header.
- [ ] Opening `/oauth/authorize` from a browser whose email is not on the allow-list is refused by Cloudflare Access.
- [ ] Stopping one collector marks only its data stale; the API and other collectors keep working.
- [ ] A merged PR reaches staging with no manual step, and `promote.yml` takes it to prod with no rebuild.
- [ ] Restoring last night's prod backup into staging works, tasks and their log included.

## Later and out of scope

**Later, once tasks have run on helm-server for a few weeks:**

- Meeting transcripts: Granola notes land in helm-server instead of the vault, searchable and linked to projects and tasks.
- Projects as the source of truth, with each project's charter and status kept in helm-server.
- The Mac scripts in jayepolo/helm (the digest, the morning briefing, the health check and the others) move onto helm-server as scheduled jobs, one at a time.
- Ticking tasks off from the dashboard, through helm-server.
- The Money panel's data, once Jay picks the source.

**Out of scope:** other users and sharing, moving or paying money, deleting tasks, and any write to his Google, GitHub or vault data.

## Sources

Read on December 10 and 11, 2026.

- Helm charter (vault: `Projects/Helm/charter.md`), for the why, standards and the seven decisions.
- Helm dashboard PRD (vault: `Projects/Helm/dashboard-prd.md`), for the screen this server feeds.
- jayepolo/tanzu2: docs/development-lifecycle.md, docs/cicd-operating-procedure.md, docs/backup-system.md and docs/patterns/.
- jayepolo/seconded: package.json, Dockerfile, .github/workflows/ci.yml and .planning/REQUIREMENTS.md.
- jayepolo/helm: install.sh, claude/settings.json, hooks/, launchagents/, scripts/ and vault-scripts/.
- Claude's connector docs on authentication: OAuth with dynamic client registration, PKCE, redirect addresses and time limits.
- Home Assistant's Ambient Weather Network integration, for reading a shared station with no key.
