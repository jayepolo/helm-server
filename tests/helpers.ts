import { Client } from "pg";
import { closeDb, getDb } from "@/db/client";

export const ACTOR = "test";
export const TOKEN = "t".repeat(40);

// Wipes every table between tests. task_events refuses TRUNCATE by design,
// so this runs as the admin role with triggers suspended for the session:
// the test cleanup is the one place that may rewrite history.
export async function resetDb() {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url?.includes("helm_test")) throw new Error("DATABASE_ADMIN_URL must name helm_test");
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query("SET session_replication_role = replica");
    await admin.query("TRUNCATE task_events, tasks, projects, collector_state RESTART IDENTITY CASCADE");
  } finally {
    await admin.end();
  }
}

export function db() {
  return getDb();
}

export { closeDb };
