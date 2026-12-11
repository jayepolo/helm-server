import { getDb } from "@/db/client";
import { authenticate, unauthorized } from "@/lib/auth";
import { buildScreen } from "@/screen/build";

export const dynamic = "force-dynamic";

// SCREEN-01 / READ-01: the dashboard's one read. A read-only token
// (HELM_READ_TOKENS) is enough; it opens nothing else.
export async function GET(req: Request) {
  if (!authenticate(req, "read")) return unauthorized();
  const screen = await buildScreen(getDb());
  return Response.json(screen, { headers: { "cache-control": "no-store" } });
}
