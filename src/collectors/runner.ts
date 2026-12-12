import type { Db } from "@/db/client";
import { collectForecast } from "./forecast";
import { collectHost } from "./host";
import { collectHourly } from "./hourly";
import { collectMail, NotConfigured } from "./mail";
import { collectMarkets } from "./markets";
import { collectPipelines } from "./pipelines";
import { recordError, recordOk } from "./state";
import { collectSystems } from "./systems";
import { collectWeather } from "./weather";

// The schedule (helm-server PRD, Collectors). Each collector runs on its own
// timer, never overlaps itself, and a failure in one never touches another.
// `stale_after` tells the screen when to mark the panel stale (DASH-04).
export const COLLECTORS = {
  weather: { every: 5 * 60_000, staleAfter: 20 * 60_000, run: collectWeather },
  forecast: { every: 60 * 60_000, staleAfter: 3 * 60 * 60_000, run: collectForecast },
  hourly: { every: 60 * 60_000, staleAfter: 3 * 60 * 60_000, run: collectHourly },
  systems: { every: 2 * 60_000, staleAfter: 10 * 60_000, run: collectSystems },
  host: { every: 60_000, staleAfter: 5 * 60_000, run: collectHost },
  pipelines: { every: 5 * 60_000, staleAfter: 20 * 60_000, run: collectPipelines },
  mail: { every: 5 * 60_000, staleAfter: 20 * 60_000, run: collectMail },
  markets: { every: 5 * 60_000, staleAfter: 30 * 60_000, run: collectMarkets },
} as const;

export type CollectorName = keyof typeof COLLECTORS;

export async function runCollector(db: Db, name: CollectorName) {
  try {
    const data = await COLLECTORS[name].run();
    await recordOk(db, name, data);
  } catch (e) {
    if (e instanceof NotConfigured) {
      await recordError(db, name, "not configured");
      return;
    }
    console.error(`[collector ${name}]`, (e as Error).message);
    await recordError(db, name, e).catch(() => {});
  }
}

let started = false;

export function startCollectors(db: Db) {
  if (started) return;
  started = true;
  (Object.keys(COLLECTORS) as CollectorName[]).forEach((name, i) => {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        await runCollector(db, name);
      } finally {
        running = false;
      }
    };
    // Stagger the first runs a little so a restart doesn't fire every
    // request at once, then repeat on the collector's interval.
    setTimeout(tick, 2_000 + i * 1_500).unref();
    setInterval(tick, COLLECTORS[name].every).unref();
  });
  console.log(`[collectors] started: ${Object.keys(COLLECTORS).join(", ")}`);
}
