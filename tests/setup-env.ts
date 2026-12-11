import { config } from "dotenv";

// Point the suite at the dedicated helm_test database. In CI no .env.test
// exists and the job env already names helm_test.
config({ path: ".env.test", override: true, quiet: true });
config({ path: ".env.local", quiet: true });
config({ quiet: true });

if (!(process.env.DATABASE_URL ?? "").includes("helm_test")) {
  throw new Error(
    "tests/setup-env.ts: DATABASE_URL does not name helm_test. Copy .env.test.example to .env.test and run npm run test:db.",
  );
}

process.env.HELM_API_TOKENS ??= `test:${"t".repeat(40)}`;
process.env.HELM_READ_TOKENS ??= `dashboard:${"r".repeat(40)}`;
process.env.HELM_COLLECTORS = "off";
