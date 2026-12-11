import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// The latest result of each collector (weather, nws, systems, mail). One row
// per collector, overwritten on every run: this is a cache for the screen,
// not history. A failed run keeps the last good data and records the error,
// so the dashboard can show old data marked stale instead of nothing.
export const collectorState = pgTable("collector_state", {
  name: text("name").primaryKey(),
  data: jsonb("data"),
  okAt: timestamp("ok_at", { withTimezone: true }),
  error: text("error"),
  errorAt: timestamp("error_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type CollectorState = typeof collectorState.$inferSelect;
