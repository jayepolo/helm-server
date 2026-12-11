import { config } from "dotenv";
import { Client } from "pg";

// Creates the two database roles, locally and in CI. On Tanzu the compose
// db-init step does the same with scripts/db-bootstrap-container.sql.
//   helm_migrator  owns the database and runs migrations (DDL)
//   helm_app       the running app: rows only (grants in migration 0001)
config({ path: ".env.local", quiet: true });
config({ quiet: true });

async function main() {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminUrl) throw new Error("DATABASE_ADMIN_URL is required for db:bootstrap (local dev and CI only)");
  const migratorPassword = process.env.HELM_MIGRATOR_PASSWORD ?? "changeme-migrator-local";
  const appPassword = process.env.HELM_APP_PASSWORD ?? "changeme-app-local";

  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_migrator') THEN
          CREATE ROLE helm_migrator WITH LOGIN;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_app') THEN
          CREATE ROLE helm_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END $$;
    `);
    await client.query(`ALTER ROLE helm_migrator WITH PASSWORD ${literal(migratorPassword)}`);
    await client.query(`ALTER ROLE helm_app WITH PASSWORD ${literal(appPassword)}`);
    // Postgres 15+ grants CREATE on a database only to its owner, and
    // drizzle-kit creates its own "drizzle" schema, so the migrator owns it.
    const { rows } = await client.query<{ db: string }>("SELECT current_database() AS db");
    await client.query(`ALTER DATABASE "${rows[0].db.replace(/"/g, '""')}" OWNER TO helm_migrator`);
    await client.query(`ALTER SCHEMA public OWNER TO helm_migrator`);
    console.log(`[db:bootstrap] helm_migrator and helm_app ready on ${rows[0].db}`);
  } finally {
    await client.end();
  }
}

function literal(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
