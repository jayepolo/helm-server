import { getJson } from "./http";
import { PLACES } from "./places";

// WX-03: today's high, low and rain chance from the National Weather Service.
// /points gives each place's forecast URL; it rarely changes, so it is cached
// for the life of the process.

type Period = {
  name: string;
  startTime: string;
  endTime?: string;
  isDaytime: boolean;
  temperature: number;
  probabilityOfPrecipitation?: { value: number | null };
  shortForecast: string;
};

export type DayForecast = {
  place: string;
  high_f: number | null;
  low_f: number | null;
  rain_chance: number | null;
  summary: string | null;
  // start/end: when the period runs, so the dashboard can put its high or
  // low on the hourly trend line.
  periods: { name: string; start: string; end: string | null; temp_f: number; rain_chance: number | null; summary: string; daytime: boolean }[];
};

const forecastUrl = new Map<string, string>();

async function urlFor(lat: number, lon: number) {
  const key = `${lat},${lon}`;
  const hit = forecastUrl.get(key);
  if (hit) return hit;
  const body = await getJson<{ properties: { forecast: string } }>(`https://api.weather.gov/points/${key}`, {
    headers: { accept: "application/geo+json" },
  });
  forecastUrl.set(key, body.properties.forecast);
  return body.properties.forecast;
}

// The first two periods cover "today/tonight" (or "tonight/tomorrow" after
// about 6 PM): the daytime one gives the high, the night one the low.
export function summarize(place: string, periods: Period[]): DayForecast {
  const first = periods.slice(0, 2);
  const day = first.find((p) => p.isDaytime);
  const night = first.find((p) => !p.isDaytime);
  const chances = first.map((p) => p.probabilityOfPrecipitation?.value).filter((v): v is number => typeof v === "number");
  return {
    place,
    high_f: day?.temperature ?? null,
    low_f: night?.temperature ?? null,
    rain_chance: chances.length ? Math.max(...chances) : null,
    summary: first[0]?.shortForecast ?? null,
    periods: periods.slice(0, 4).map((p) => ({
      name: p.name,
      start: p.startTime,
      end: p.endTime ?? null,
      temp_f: p.temperature,
      rain_chance: p.probabilityOfPrecipitation?.value ?? null,
      summary: p.shortForecast,
      daytime: p.isDaytime,
    })),
  };
}

export async function collectForecast(): Promise<{ places: (DayForecast | { place: string; error: string })[] }> {
  const places = await Promise.all(
    PLACES.map(async (p) => {
      try {
        const url = await urlFor(p.lat, p.lon);
        const body = await getJson<{ properties: { periods: Period[] } }>(url, { headers: { accept: "application/geo+json" } });
        return summarize(p.key, body.properties.periods);
      } catch (e) {
        return { place: p.key, error: (e as Error).message };
      }
    }),
  );
  if (places.every((s) => "error" in s)) throw new Error("NWS answered for no place");
  return { places };
}
