import { and, asc, desc, eq, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { projects, taskEvents, tasks, type Task } from "@/db/schema";
import { ConflictError, InvalidStateError, NotFoundError } from "./errors";
import {
  addProjectInput,
  addTaskInput,
  listTasksInput,
  reorderProjectsInput,
  taskPatch,
  type AddProjectInput,
  type ReorderProjectsInput,
  type AddTaskInput,
  type ListTasksInput,
  type TaskPatch,
} from "./schemas";

// The one place that changes tasks. Every write runs in a transaction that
// changes the row, bumps its version and appends one task_events row, so the
// log and the table can never disagree.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Exec = Db | Tx;

export type TaskView = {
  id: string;
  title: string;
  notes: string | null;
  status: Task["status"];
  priority: Task["priority"];
  due_on: string | null;
  scheduled_on: string | null;
  start_on: string | null;
  project: string | null;
  tags: string[];
  recurrence: string | null;
  source: string;
  completed_at: string | null;
  dropped_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export type TaskEventView = {
  kind: string;
  actor: string;
  at: string;
  version_after: number;
  changes: Record<string, unknown>;
};

const PRIORITY_RANK = sql`case ${tasks.priority}
  when 'highest' then 0 when 'high' then 1 when 'medium' then 2
  when 'low' then 4 when 'lowest' then 5 else 3 end`;

const taskColumns = {
  task: tasks,
  projectSlug: projects.slug,
};

function view(row: { task: Task; projectSlug: string | null }): TaskView {
  const t = row.task;
  return {
    id: t.id,
    title: t.title,
    notes: t.notes,
    status: t.status,
    priority: t.priority,
    due_on: t.dueOn,
    scheduled_on: t.scheduledOn,
    start_on: t.startOn,
    project: row.projectSlug,
    tags: t.tags,
    recurrence: t.recurrence,
    source: t.source,
    completed_at: t.completedAt?.toISOString() ?? null,
    dropped_at: t.droppedAt?.toISOString() ?? null,
    created_at: t.createdAt.toISOString(),
    updated_at: t.updatedAt.toISOString(),
    version: t.version,
  };
}

async function readTask(db: Exec, id: string, opts: { lock?: boolean } = {}): Promise<TaskView> {
  if (!isUuid(id)) throw new NotFoundError(`task ${id}`);
  const q = db.select(taskColumns).from(tasks).leftJoin(projects, eq(projects.id, tasks.projectId)).where(eq(tasks.id, id));
  const [row] = opts.lock ? await q.for("update", { of: tasks }) : await q;
  if (!row) throw new NotFoundError(`task ${id}`);
  return view(row);
}

function isUuid(s: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

async function projectIdFor(db: Exec, slug: string | null | undefined): Promise<string | null | undefined> {
  if (slug === undefined) return undefined;
  if (slug === null) return null;
  const [p] = await db.select({ id: projects.id }).from(projects).where(eq(projects.slug, slug));
  if (p) return p.id;
  const known = await db.select({ slug: projects.slug }).from(projects).orderBy(asc(projects.slug));
  const list = known.map((k) => k.slug).join(", ") || "none yet";
  throw new NotFoundError(`project "${slug}" (known projects: ${list}; add_project creates one)`);
}

// Columns a patch can touch, in TaskView names, mapped to table columns.
const PATCHABLE = {
  title: "title",
  notes: "notes",
  priority: "priority",
  due_on: "dueOn",
  scheduled_on: "scheduledOn",
  start_on: "startOn",
  tags: "tags",
  recurrence: "recurrence",
} as const;

function diff(before: TaskView, after: TaskView) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of [...Object.keys(PATCHABLE), "project", "status"] as (keyof TaskView)[]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changes[key] = { from: before[key], to: after[key] };
    }
  }
  return changes;
}

async function appendEvent(
  db: Exec,
  taskId: string,
  kind: (typeof taskEvents.$inferInsert)["kind"],
  actor: string,
  versionAfter: number,
  changes: Record<string, unknown>,
) {
  await db.insert(taskEvents).values({ taskId, kind, actor, versionAfter, changes });
}

export async function listTasks(db: Db, input: ListTasksInput = {}): Promise<TaskView[]> {
  const f = listTasksInput.parse(input);
  const where: SQL[] = [];
  if (f.status !== "all") where.push(eq(tasks.status, f.status));
  if (f.project) where.push(eq(projects.slug, f.project));
  if (f.tag) where.push(sql`${f.tag} = any(${tasks.tags})`);
  if (f.due_on_or_before) where.push(lte(tasks.dueOn, f.due_on_or_before));
  if (f.search) {
    const like = `%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(tasks.title, like), ilike(tasks.notes, like))!);
  }
  const rows = await db
    .select(taskColumns)
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(
      // Open work: soonest due first, undated last, then by priority.
      // Finished work: most recently closed first.
      f.status === "open" ? sql`${tasks.dueOn} asc nulls last` : desc(sql`coalesce(${tasks.completedAt}, ${tasks.droppedAt}, ${tasks.updatedAt})`),
      asc(PRIORITY_RANK),
      asc(tasks.createdAt),
    )
    .limit(f.limit);
  return rows.map(view);
}

export async function getTask(db: Db, id: string): Promise<TaskView & { history: TaskEventView[] }> {
  const task = await readTask(db, id);
  const events = await db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, id))
    .orderBy(desc(taskEvents.id))
    .limit(25);
  return {
    ...task,
    history: events.map((e) => ({
      kind: e.kind,
      actor: e.actor,
      at: e.at.toISOString(),
      version_after: e.versionAfter,
      changes: e.changes as Record<string, unknown>,
    })),
  };
}

export async function addTask(
  db: Db,
  input: AddTaskInput,
  actor: string,
  origin: { source?: string; sourceRef?: string } = {},
): Promise<TaskView> {
  const t = addTaskInput.parse(input);
  return db.transaction(async (tx) => {
    const projectId = await projectIdFor(tx, t.project);
    const [row] = await tx
      .insert(tasks)
      .values({
        title: t.title,
        notes: t.notes ?? null,
        priority: t.priority ?? null,
        dueOn: t.due_on ?? null,
        scheduledOn: t.scheduled_on ?? null,
        startOn: t.start_on ?? null,
        projectId: projectId ?? null,
        tags: dedupe(t.tags ?? []),
        recurrence: t.recurrence ?? null,
        source: origin.source ?? "mcp",
        sourceRef: origin.sourceRef ?? null,
      })
      .returning({ id: tasks.id });
    const created = await readTask(tx, row.id);
    await appendEvent(tx, created.id, "created", actor, created.version, { task: created });
    return created;
  });
}

export async function updateTask(
  db: Db,
  id: string,
  expectedVersion: number,
  patch: TaskPatch,
  actor: string,
): Promise<TaskView> {
  const p = taskPatch.parse(patch);
  return db.transaction(async (tx) => {
    const before = await readTask(tx, id, { lock: true });
    if (before.version !== expectedVersion) throw new ConflictError(id, before.version);

    const set: Partial<typeof tasks.$inferInsert> = {};
    for (const [key, column] of Object.entries(PATCHABLE) as [keyof typeof PATCHABLE, (typeof PATCHABLE)[keyof typeof PATCHABLE]][]) {
      const value = p[key];
      if (value === undefined) continue;
      (set as Record<string, unknown>)[column] = key === "tags" ? dedupe(value as string[]) : value;
    }
    const projectId = await projectIdFor(tx, p.project);
    if (projectId !== undefined) set.projectId = projectId;

    return writeChange(tx, before, set, "updated", actor);
  });
}

export async function completeTask(db: Db, id: string, actor: string, expectedVersion?: number): Promise<TaskView> {
  return transition(db, id, actor, expectedVersion, "done");
}

export async function reopenTask(db: Db, id: string, actor: string, expectedVersion?: number): Promise<TaskView> {
  return transition(db, id, actor, expectedVersion, "open");
}

export async function dropTask(
  db: Db,
  id: string,
  actor: string,
  opts: { expectedVersion?: number; reason?: string } = {},
): Promise<TaskView> {
  return transition(db, id, actor, opts.expectedVersion, "dropped", opts.reason);
}

// Status changes need no version from the caller: "mark it done" is safe to
// apply on top of someone else's edit. When the caller does pass one, it is
// checked like any other edit.
async function transition(
  db: Db,
  id: string,
  actor: string,
  expectedVersion: number | undefined,
  to: TaskView["status"],
  reason?: string,
): Promise<TaskView> {
  return db.transaction(async (tx) => {
    const before = await readTask(tx, id, { lock: true });
    if (expectedVersion !== undefined && before.version !== expectedVersion) {
      throw new ConflictError(id, before.version);
    }
    if (before.status === to) {
      throw new InvalidStateError(`task ${id} is already ${to}`);
    }
    const now = new Date();
    const set: Partial<typeof tasks.$inferInsert> = {
      status: to,
      completedAt: to === "done" ? now : null,
      droppedAt: to === "dropped" ? now : null,
    };
    const kind = to === "done" ? "completed" : to === "dropped" ? "dropped" : "reopened";
    return writeChange(tx, before, set, kind, actor, reason ? { reason } : {});
  });
}

async function writeChange(
  tx: Tx,
  before: TaskView,
  set: Partial<typeof tasks.$inferInsert>,
  kind: (typeof taskEvents.$inferInsert)["kind"],
  actor: string,
  extra: Record<string, unknown> = {},
): Promise<TaskView> {
  const updated = await tx
    .update(tasks)
    .set({ ...set, updatedAt: new Date(), version: sql`${tasks.version} + 1` })
    .where(and(eq(tasks.id, before.id), eq(tasks.version, before.version)))
    .returning({ id: tasks.id });
  // The row is locked FOR UPDATE above, so this only trips if the lock was
  // somehow skipped. Kept as a second guard on the version rule.
  if (updated.length === 0) throw new ConflictError(before.id, (await readTask(tx, before.id)).version);
  const after = await readTask(tx, before.id);
  await appendEvent(tx, after.id, kind, actor, after.version, { ...diff(before, after), ...extra });
  return after;
}

function dedupe(tags: string[]) {
  return [...new Set(tags)];
}

export async function listProjects(db: Db) {
  const rows = await db
    .select({
      slug: projects.slug,
      name: projects.name,
      status: projects.status,
      // Spelled out: inside a select list drizzle prints columns without
      // their table, and an unqualified "id" here would bind to tasks.id.
      open_tasks: sql<number>`(select count(*)::int from tasks t where t.project_id = "projects"."id" and t.status = 'open')`,
    })
    .from(projects)
    .orderBy(asc(projects.position), asc(projects.slug));
  return rows;
}

export async function addProject(db: Db, input: AddProjectInput) {
  const p = addProjectInput.parse(input);
  const [row] = await db
    .insert(projects)
    .values({ slug: p.slug, name: p.name, position: sql`(select coalesce(max(position), -1) + 1 from projects)` })
    .onConflictDoNothing({ target: projects.slug })
    .returning({ slug: projects.slug, name: projects.name, status: projects.status });
  if (!row) throw new InvalidStateError(`project "${p.slug}" already exists`);
  return row;
}

// Sets Jay's project order. The named slugs come first, in the order given;
// every other project follows in its current order. Only rows whose position
// moves are touched (and get a new version). Unknown slugs change nothing.
export async function reorderProjects(db: Db, input: ReorderProjectsInput) {
  const { slugs } = reorderProjectsInput.parse(input);
  return db.transaction(async (tx) => {
    // Lock the table's rows so two reorders can't interleave.
    const all = await tx
      .select({ id: projects.id, slug: projects.slug, position: projects.position })
      .from(projects)
      .orderBy(asc(projects.position), asc(projects.slug))
      .for("update");
    const bySlug = new Map(all.map((p) => [p.slug, p]));
    const unknown = slugs.filter((s) => !bySlug.has(s));
    if (unknown.length) throw new NotFoundError(`project${unknown.length > 1 ? "s" : ""} ${unknown.map((s) => `"${s}"`).join(", ")}`);
    const named = new Set(slugs);
    const order = [...slugs, ...all.filter((p) => !named.has(p.slug)).map((p) => p.slug)];
    for (const [i, s] of order.entries()) {
      const p = bySlug.get(s)!;
      if (p.position === i) continue;
      await tx
        .update(projects)
        .set({ position: i, version: sql`${projects.version} + 1`, updatedAt: sql`now()` })
        .where(eq(projects.id, p.id));
    }
    return order;
  });
}
