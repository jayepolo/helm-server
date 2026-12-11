import { z } from "zod";
import { ConflictError, InvalidStateError, NotFoundError } from "@/tasks/errors";

// Maps the service's expected errors to HTTP for the REST task routes.
export async function respond(fn: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json({ task: await fn() }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof NotFoundError) return Response.json({ error: e.message }, { status: 404 });
    if (e instanceof ConflictError) return Response.json({ error: e.message, version: e.currentVersion }, { status: 409 });
    if (e instanceof InvalidStateError) return Response.json({ error: e.message }, { status: 409 });
    if (e instanceof z.ZodError) return Response.json({ error: `invalid input: ${z.prettifyError(e)}` }, { status: 400 });
    console.error("[api/v1/tasks] failed", e);
    return Response.json({ error: "helm-server hit an internal error; nothing was changed" }, { status: 500 });
  }
}

export async function body(req: Request): Promise<Record<string, unknown>> {
  const b = await req.json().catch(() => ({}));
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}
