import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { projects } from "./projects";

// No "deleted" status, by design (TASK-04): a task is dropped, never
// deleted, so every task can be found and reopened, and the event log always
// has a row to point at.
export const taskStatus = pgEnum("task_status", ["open", "done", "dropped"]);

// The five levels Obsidian Tasks uses, so the vault import (IMPORT-02) maps
// one to one. Null means no priority was set.
export const taskPriority = pgEnum("task_priority", ["highest", "high", "medium", "low", "lowest"]);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    notes: text("notes"),
    status: taskStatus("status").notNull().default("open"),
    priority: taskPriority("priority"),
    // Calendar days, not instants: "due Friday" is the same day wherever Jay is.
    dueOn: date("due_on"),
    scheduledOn: date("scheduled_on"),
    startOn: date("start_on"),
    projectId: uuid("project_id").references(() => projects.id),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    // Obsidian Tasks recurrence text ("every week on Monday"), kept verbatim.
    // Stored only: the next occurrence is created by whoever completes it.
    recurrence: text("recurrence"),
    // Where the task came from: "mcp", "api" or "obsidian".
    source: text("source").notNull().default("mcp"),
    // For imports, a stable key for the vault line (IMPORT-03), so a second
    // run of the import updates nothing and duplicates nothing.
    sourceRef: text("source_ref"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    droppedAt: timestamp("dropped_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Optimistic concurrency (TASK-05): every write bumps it, and an edit
    // naming an older version is refused instead of silently overwriting.
    version: integer("version").notNull().default(1),
  },
  (t) => [
    index("tasks_status_due_idx").on(t.status, t.dueOn),
    index("tasks_project_idx").on(t.projectId),
    uniqueIndex("tasks_source_ref_uq").on(t.source, t.sourceRef).where(sql`${t.sourceRef} is not null`),
    check("tasks_title_not_blank", sql`length(btrim(${t.title})) > 0`),
    check(
      "tasks_status_timestamps",
      sql`(${t.status} = 'done') = (${t.completedAt} is not null) and (${t.status} = 'dropped') = (${t.droppedAt} is not null)`,
    ),
  ],
);

export const taskEventKind = pgEnum("task_event_kind", ["created", "updated", "completed", "reopened", "dropped"]);

// Append-only (TASK-06). The migration adds a trigger that refuses UPDATE and
// DELETE, so the history cannot be rewritten even by a bug in this app.
export const taskEvents = pgTable(
  "task_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id),
    kind: taskEventKind("kind").notNull(),
    // Who made the change: the token's name for now ("claude-code"), the
    // OAuth client's name once AUTH-01 lands.
    actor: text("actor").notNull(),
    // Field-level before/after for updates; the full row for "created".
    changes: jsonb("changes").notNull().default(sql`'{}'::jsonb`),
    versionAfter: integer("version_after").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("task_events_task_idx").on(t.taskId, t.id)],
);

export type Task = typeof tasks.$inferSelect;
export type TaskEvent = typeof taskEvents.$inferSelect;
