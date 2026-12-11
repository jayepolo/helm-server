# Roadmap

1. **Tasks and MCP (this PR).** Schema, task service, MCP endpoint, bearer
   tokens, CI, image.
2. **Obsidian import.** A script in jayepolo/helm that reads the vault's open
   tasks and posts them, keyed by source_ref so a rerun changes nothing.
3. **Deploy.** Infisical project, Dokploy staging and prod, Cloudflare tunnel
   route for helm-api.pololabs.io with /mcp and /api/health outside Access.
   Waits for Jay's yes.
4. **OAuth for claude.ai.** AUTH-01..08, so the claude.ai connector and Duet
   chats can use the same tools.
5. **Projects feed.** Claude Code hook, GitHub, summaries.
6. **Collectors and the screen API**, then the dashboard repo.
