import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

let pool: Pool | undefined;
let db: Db | undefined;

// One pool per process. helm-server is a single small container, so a small
// pool is plenty and leaves Postgres connections for the worker and backups.
export function getDb(): Db {
  if (!db) {
    pool = new Pool({ connectionString: env().DATABASE_URL, max: 5 });
    db = drizzle(pool, { schema });
  }
  return db;
}

export async function closeDb() {
  await pool?.end();
  pool = undefined;
  db = undefined;
}
