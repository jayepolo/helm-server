import { z } from "zod";

// Shared by the task service and the MCP tools, so a tool's input schema and
// the service's validation can never drift apart.

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), {
    message: "not a real calendar day",
  });

export const priority = z.enum(["highest", "high", "medium", "low", "lowest"]);
export const status = z.enum(["open", "done", "dropped"]);
export const slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lowercase letters, digits and dashes");

const title = z.string().trim().min(1).max(500);
const notes = z.string().max(20_000);
const tag = z
  .string()
  .trim()
  .regex(/^#?[\p{L}\p{N}_/-]{1,64}$/u, "a tag is letters, digits, _, / or -")
  .transform((t) => t.replace(/^#/, "").toLowerCase());

export const taskFields = {
  title,
  notes: notes.nullable().optional(),
  priority: priority.nullable().optional(),
  due_on: day.nullable().optional(),
  scheduled_on: day.nullable().optional(),
  start_on: day.nullable().optional(),
  project: slug.nullable().optional(),
  tags: z.array(tag).max(20).optional(),
  recurrence: z.string().trim().max(200).nullable().optional(),
};

export const addTaskInput = z.object(taskFields);
export type AddTaskInput = z.input<typeof addTaskInput>;

export const taskPatch = z
  .object({ ...taskFields, title: title.optional() })
  .refine((p) => Object.values(p).some((v) => v !== undefined), { message: "nothing to change" });
export type TaskPatch = z.input<typeof taskPatch>;

export const listTasksInput = z.object({
  status: z.enum(["open", "done", "dropped", "all"]).default("open"),
  project: slug.optional(),
  tag: tag.optional(),
  due_on_or_before: day.optional(),
  search: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(200).default(50),
});
export type ListTasksInput = z.input<typeof listTasksInput>;

export const addProjectInput = z.object({
  slug,
  name: z.string().trim().min(1).max(200),
});
export type AddProjectInput = z.input<typeof addProjectInput>;

// The whole order, first to last. Projects left out keep their relative
// order after the ones named.
export const reorderProjectsInput = z.object({
  slugs: z
    .array(slug)
    .min(1)
    .max(500)
    .refine((s) => new Set(s).size === s.length, "each project may appear only once"),
});
export type ReorderProjectsInput = z.input<typeof reorderProjectsInput>;
