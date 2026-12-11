import { execFileSync } from "node:child_process";
import { config } from "dotenv";

// Prepares the dedicated helm_test database for `npm test`, the same steps
// CI's test job runs. Refuses any database not named helm_test, so it can
// never touch development data.
config({ path: ".env.test", override: true, quiet: true });
config({ path: ".env.local", quiet: true });
config({ quiet: true });

for (const name of ["DATABASE_URL", "MIGRATE_DATABASE_URL", "DATABASE_ADMIN_URL"]) {
  if (!(process.env[name] ?? "").includes("helm_test")) {
    console.error(`scripts/test-db.ts: refusing to run, ${name} does not name helm_test. Copy .env.test.example to .env.test.`);
    process.exit(1);
  }
}

for (const script of ["db:bootstrap", "db:migrate"]) {
  console.log(`[test-db] npm run ${script}`);
  execFileSync("npm", ["run", script], { stdio: "inherit", env: process.env });
}
console.log("[test-db] helm_test ready");
