import { z } from "zod";

// Parsed lazily, on first use, so `next build` (which has no secrets) can
// import modules that read it.
const schema = z.object({
  DATABASE_URL: z.url(),
  // Static bearer tokens until OAuth (AUTH-01) lands. Format:
  //   name:token[,name:token...]
  // The name is recorded as the actor on every change that token makes, so
  // the event log says "claude-code" or "dashboard", never a secret.
  // Each token must be at least 32 characters; generate with
  //   openssl rand -hex 32
  HELM_API_TOKENS: z.string().min(1),
  // Read-only tokens (same name:token format) for the dashboard: they open
  // GET /api/v1/screen and nothing else, never /mcp (AUTH-07).
  HELM_READ_TOKENS: z.string().optional(),
  // Gmail, borrowed from taxbot's Google OAuth client (charter decision 4).
  // Without all three the mail collector reports "not configured".
  GMAIL_CLIENT_ID: z.string().optional(),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  GMAIL_REFRESH_TOKEN: z.string().optional(),
  // GitHub, read-only (fine-grained: Actions read, Administration read on the
  // app repos), for the CI/CD rows of the Systems panel. Optional.
  GITHUB_STATUS_TOKEN: z.string().optional(),
  // Set to "off" to keep the collectors from running (tests, one-off scripts).
  HELM_COLLECTORS: z.enum(["on", "off"]).optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}

// Tests change process.env between cases.
export function resetEnvForTests() {
  cached = undefined;
}
