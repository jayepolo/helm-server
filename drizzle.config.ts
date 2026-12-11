import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Local secrets live in .env.local (gitignored); fall back to .env.
config({ path: ".env.local", quiet: true });
config({ quiet: true });

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    // Migrations run as helm_migrator, which owns the database. The app
    // connects as helm_app, which can read and write rows but not change DDL.
    url: process.env.MIGRATE_DATABASE_URL!,
  },
});
