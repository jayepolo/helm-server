import { z } from "zod";
import { getDb } from "@/db/client";
import { authenticate, unauthorized } from "@/lib/auth";
import { NotFoundError } from "@/tasks/errors";
import { reorderProjects } from "@/tasks/service";
import { body } from "../../tasks/respond";

export const dynamic = "force-dynamic";

// PUT /api/v1/projects/order { slugs: [...] }: Jay's project order, first to
// last, as he drags projects on the dashboard. Returns the full order saved.
export async function PUT(req: Request) {
  const caller = authenticate(req, "tasks");
  if (!caller) return unauthorized();
  const b = await body(req);
  try {
    const order = await reorderProjects(getDb(), b as { slugs: string[] });
    return Response.json({ order }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof NotFoundError) return Response.json({ error: e.message }, { status: 404 });
    if (e instanceof z.ZodError) return Response.json({ error: `invalid input: ${z.prettifyError(e)}` }, { status: 400 });
    console.error("[api/v1/projects/order] failed", e);
    return Response.json({ error: "helm-server hit an internal error; nothing was changed" }, { status: 500 });
  }
}
