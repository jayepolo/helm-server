import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

export type Caller = { name: string };

type TokenEntry = { name: string; digest: Buffer };

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

const cache = new Map<string, { raw: string; entries: TokenEntry[] }>();

type TokenVar = "HELM_API_TOKENS" | "HELM_READ_TOKENS";

function tokens(varName: TokenVar): TokenEntry[] {
  const raw = env()[varName] ?? "";
  const hit = cache.get(varName);
  if (hit?.raw === raw) return hit.entries;
  const entries = raw
      .split(",")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const at = pair.indexOf(":");
        if (at <= 0) throw new Error(`${varName} entries must be name:token`);
        const name = pair.slice(0, at).trim();
        const token = pair.slice(at + 1).trim();
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
          throw new Error(`${varName}: token name "${name}" must be lowercase letters, digits and dashes`);
        }
        if (token.length < 32) throw new Error(`${varName}: the token for "${name}" is shorter than 32 characters`);
        return { name, digest: digest(token) };
      });
  cache.set(varName, { raw, entries });
  return entries;
}

// Returns the caller for a valid `Authorization: Bearer <token>`, or null.
// Comparison is on SHA-256 digests with timingSafeEqual, so neither the
// token's length nor its prefix leaks through timing. Every entry is checked,
// so the time taken does not depend on which token matched.
//
// scope "write" (the default) accepts HELM_API_TOKENS only. scope "read" also
// accepts the read-only HELM_READ_TOKENS, for GET endpoints like the screen.
// TASK_WRITERS: read-only tokens (by name) that may also change existing
// tasks through /api/v1/tasks (edit, complete, reopen, drop) and set the
// project order (PUT /api/v1/projects/order). Kept in code so the grant is
// reviewed like any other change. They still can't add tasks or projects,
// and can't reach /mcp.
export const TASK_WRITERS = new Set(["dashboard"]);

export function authenticate(req: Request, scope: "write" | "read" | "tasks" = "write"): Caller | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return null;
  const presented = digest(match[1]);
  const readers = scope === "read" ? tokens("HELM_READ_TOKENS") : scope === "tasks" ? tokens("HELM_READ_TOKENS").filter((t) => TASK_WRITERS.has(t.name)) : [];
  const pool = [...tokens("HELM_API_TOKENS"), ...readers];
  let found: Caller | null = null;
  for (const entry of pool) {
    if (timingSafeEqual(entry.digest, presented)) found = { name: entry.name };
  }
  return found;
}

export function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json", "www-authenticate": 'Bearer realm="helm"' },
  });
}
