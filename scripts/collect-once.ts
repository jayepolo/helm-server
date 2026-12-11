import { COLLECTORS, type CollectorName } from "@/collectors/runner";

// Runs collectors once and prints what they read, without touching the
// database. For checking a source by hand:
//   npx tsx scripts/collect-once.ts weather forecast
const names = (process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(COLLECTORS)) as CollectorName[];

async function main() {
  for (const name of names) {
    try {
      console.log(name, JSON.stringify(await COLLECTORS[name].run()));
    } catch (e) {
      console.log(name, "ERROR", (e as Error).message);
    }
  }
}

main();
