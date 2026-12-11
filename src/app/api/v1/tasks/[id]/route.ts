import { z } from "zod";
import { getDb } from "@/db/client";
import { authenticate, unauthorized } from "@/lib/auth";
import { taskPatch } from "@/tasks/schemas";
import { updateTask } from "@/tasks/service";
import { body, respond } from "../respond";

export const dynamic = "force-dynamic";

const input = z.object({ version: z.number().int().min(1), patch: taskPatch });

// Edit a task: { version, patch } with the same patch schema as update_task.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = authenticate(req, "tasks");
  if (!caller) return unauthorized();
  const { id } = await params;
  const b = await body(req);
  return respond(async () => {
    const { version, patch } = input.parse(b);
    return updateTask(getDb(), id, version, patch, caller.name);
  });
}
