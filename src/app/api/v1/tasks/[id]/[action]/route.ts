import { z } from "zod";
import { getDb } from "@/db/client";
import { authenticate, unauthorized } from "@/lib/auth";
import { completeTask, dropTask, reopenTask } from "@/tasks/service";
import { body, respond } from "../../respond";

export const dynamic = "force-dynamic";

const input = z.object({
  version: z.number().int().min(1).optional(),
  reason: z.string().trim().max(500).optional(),
});

// POST /api/v1/tasks/:id/complete | reopen | drop, optionally { version, reason }.
export async function POST(req: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  const caller = authenticate(req, "tasks");
  if (!caller) return unauthorized();
  const { id, action } = await params;
  const b = await body(req);
  return respond(async () => {
    const { version, reason } = input.parse(b);
    const db = getDb();
    if (action === "complete") return completeTask(db, id, caller.name, version);
    if (action === "reopen") return reopenTask(db, id, caller.name, version);
    if (action === "drop") return dropTask(db, id, caller.name, { expectedVersion: version, reason });
    throw new z.ZodError([{ code: "custom", path: ["action"], message: "use complete, reopen or drop", input: action }]);
  });
}
