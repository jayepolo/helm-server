import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { collectorState, type CollectorState } from "@/db/schema";

// Each collector keeps one row. Success replaces the data; failure keeps the
// last good data and records the error beside it.

export async function recordOk(db: Db, name: string, data: unknown) {
  const now = new Date();
  await db
    .insert(collectorState)
    .values({ name, data, okAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: collectorState.name, set: { data, okAt: now, error: null, errorAt: null, updatedAt: now } });
}

export async function recordError(db: Db, name: string, error: unknown) {
  const now = new Date();
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  await db
    .insert(collectorState)
    .values({ name, error: message, errorAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: collectorState.name, set: { error: message, errorAt: now, updatedAt: now } });
}

export async function readStates(db: Db): Promise<Map<string, CollectorState>> {
  const rows = await db.select().from(collectorState).where(sql`true`);
  return new Map(rows.map((r) => [r.name, r]));
}
