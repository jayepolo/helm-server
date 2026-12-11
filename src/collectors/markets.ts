import { getJson } from "./http";

// MKT-01: the S&P 500 today (change from yesterday's close) and its last
// 30 days of daily closes, from Yahoo Finance's public chart endpoint (no
// key). Stooq was the other candidate but puts a bot check in front of it.

const URL = "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=1mo&interval=1d";

type Chart = {
  chart: {
    result:
      | {
          meta: { symbol: string; shortName?: string; regularMarketPrice?: number; regularMarketTime?: number };
          timestamp?: number[];
          indicators: { quote: { close: (number | null)[] }[] };
        }[]
      | null;
    error: unknown;
  };
};

export type MarketIndex = {
  symbol: string;
  name: string;
  price: number;
  prev_close: number | null;
  change: number | null;
  change_pct: number | null;
  as_of: string | null; // when the price was last traded
  closes: { day: string; close: number }[]; // the last ~30 days, oldest first
};

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

// New York's calendar day for a unix time, as YYYY-MM-DD.
const nyDay = (t: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t * 1000));

export function summarize(body: Chart): MarketIndex {
  const r = body.chart.result?.[0];
  if (!r) throw new Error("no chart in the response");
  const stamps = r.timestamp ?? [];
  const raw = r.indicators.quote[0]?.close ?? [];
  const closes = stamps
    .map((t, i) => ({ day: nyDay(t), close: raw[i] }))
    .filter((c): c is { day: string; close: number } => typeof c.close === "number")
    .map((c) => ({ day: c.day, close: round(c.close) }));
  const price = r.meta.regularMarketPrice ?? closes.at(-1)?.close;
  if (typeof price !== "number") throw new Error("no price in the response");
  // The last bar is the latest trading day (today while the market is open
  // or after it closes); the one before it is the previous close.
  const prev = closes.length >= 2 ? closes.at(-2)!.close : null;
  const change = prev === null ? null : round(price - prev);
  return {
    symbol: r.meta.symbol,
    name: r.meta.shortName ?? "S&P 500",
    price: round(price),
    prev_close: prev,
    change,
    change_pct: prev === null || change === null ? null : round((change / prev) * 100),
    as_of: r.meta.regularMarketTime ? new Date(r.meta.regularMarketTime * 1000).toISOString() : null,
    closes,
  };
}

export async function collectMarkets() {
  return { sp500: summarize(await getJson<Chart>(URL)) };
}
