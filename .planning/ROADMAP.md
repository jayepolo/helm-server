# Roadmap

1. **Tasks and MCP.** Schema, task service, MCP endpoint, bearer tokens, CI,
   image. Done (#1).
2. **Deploy.** Infisical, Dokploy staging and prod, Cloudflare tunnel route
   for helm-api.pololabs.io. Done; prod live 2026-12-11.
3. **Obsidian import.** `scripts/import-vault.ts` in this repo, keyed by
   source_ref so a rerun changes nothing. Ran on prod 2026-12-11 with
   `--since 2026-09-12` (62 tasks); PR #3.
4. **Restore test.** Done 2026-12-11: the tanzu2 backup-runner dump restored
   into a scratch postgres:17 on tanzu2 matched prod exactly (13 projects, 63
   tasks, 64 events, same task checksum, append-only triggers present). Not
   yet tested: decrypting the offsite copy with the age key.
5. **Projects feed.** Claude Code hook, GitHub, summaries (SUMM-01 only;
   SUMM-02 needs the claude.ai connector).
6. **Collectors and the screen API**, then the dashboard repo.

Deferred: **OAuth for claude.ai** (AUTH-01..08). Jay works in Claude Code,
which uses a bearer token, so claude.ai, mobile and Duet access waits until
he asks for it. Claude Desktop can use the bearer token through `mcp-remote`
if ever needed.
