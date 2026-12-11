import { integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const projectStatus = pgEnum("project_status", ["active", "paused", "done"]);

// Projects are thin in this first version: tasks point at them so the
// dashboard can group work. The project update feed (PROJ-01..04) arrives
// with the Claude Code hook in a later PR.
export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Stable, human-typed key ("seconded", "helm"). Claude sessions pass this,
  // never the uuid.
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  status: projectStatus("status").notNull().default("active"),
  // Jay's order for the dashboard and list_projects: lowest first. Set by
  // dragging projects on the screen; a new project goes to the end.
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  version: integer("version").notNull().default(1),
});

export type Project = typeof projects.$inferSelect;
