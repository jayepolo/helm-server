# Requirements

IDs match the Helm server PRD. Status as of the first PR.

| ID | Requirement | Status |
|----|-------------|--------|
| TASK-01 | Tasks have title, notes, status, priority, due/scheduled/start days, project, tags, recurrence | Done |
| TASK-02 | MCP tools list_tasks, get_task, add_task, update_task, complete_task, reopen_task, drop_task, list_projects | Done (+ add_project) |
| TASK-03 | Open tasks list soonest due first, then priority | Done |
| TASK-04 | No deletes: drop and reopen | Done (app role has no DELETE) |
| TASK-05 | Optimistic concurrency on edits | Done (version field, row lock) |
| TASK-06 | Append-only change log | Done (trigger refuses UPDATE/DELETE/TRUNCATE) |
| IMPORT-01..05 | One-time Obsidian import, idempotent by source_ref | Importer built (`npm run import:vault`); prod run pending |
| AUTH-01..08 | OAuth 2.1 with dynamic client registration and PKCE for claude.ai | Not started; static bearer tokens for now |
| PROJ-01..04, HOOK-01..03, GH-01, SUMM-01/02 | Project feed, Claude Code hook, GitHub, summaries | Not started |
| CAL-01, MAIL-01, WX-01..03, HLTH-01, SCREEN-01 | Collectors and the dashboard screen API | Not started |
| OPS-01..10 | Platform: CI, images, health, backups, migrations on boot | CI, image, health, pre-migrate backup done; deploy waits for Jay |
