import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

export type Caller = { name: string };

type TokenEntry = { name: string; digest: Buffer };

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

let parsedFrom: string | undefined;
let entries: TokenEntry[] = [];

function tokens(): TokenEntry[] {
  const raw = env().HELM_API_TOKENS;
  if (raw !== parsedFrom) {
    entries = raw
      .split(",")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const at = pair.indexOf(":");
        if (at <= 0) throw new Error("HELM_API_TOKENS entries must be name:token");
        const name = pair.slice(0, at).trim();
        const token = pair.slice(at + 1).trim();
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
          throw new Error(`HELM_API_TOKENS: token name "${name}" must be lowercase letters, digits and dashes`);
        }
        if (token.length < 32) throw new Error(`HELM_API_TOKENS: the token for "${name}" is shorter than 32 characters`);
        return { name, digest: digest(token) };
      });
    parsedFrom = raw;
  }
  return entries;
}

// Returns the caller for a valid `Authorization: Bearer <token>`, or null.
// Comparison is on SHA-256 digests with timingSafeEqual, so neither the
// token's length nor its prefix leaks through timing. Every entry is checked,
// so the time taken does not depend on which token matched.
export function authenticate(req: Request): Caller | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return null;
  const presented = digest(match[1]);
  let found: Caller | null = null;
  for (const entry of tokens()) {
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
