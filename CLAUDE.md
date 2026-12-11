# helm-server

Read `.planning/PROJECT.md` first, then the README.

- Never push to main; open a draft PR. CI must be green.
- Tasks are never deleted, and `task_events` is append-only. Don't add a
  delete path or a migration that rewrites history.
- Every task change goes through `src/tasks/service.ts`, in one transaction
  that bumps the version and appends an event.
- MCP tool inputs reuse the zod schemas in `src/tasks/schemas.ts`.
- A schema change needs its generated migration in the same commit.
- Next.js here is 16.5: read `node_modules/next/dist/docs/` before writing
  framework code; route handlers only, no middleware.ts.
- Never paste secret values into a chat or commit them; secrets live in
  Infisical.
