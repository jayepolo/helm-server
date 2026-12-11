import { getJson } from "./http";
import { PLACES } from "./places";

// The weather panel's background trend: hourly temperature, chance of
// precipitation and expected amount, from 6 hours ago to 48 hours ahead.
// Open-Meteo, no key. NWS's hourly forecast has no amounts, so it isn't used.

export type HourlyTrend = {
  place: string;
  hours: { at: string; temp_f: number | null; precip_chance: number | null; precip_in: number | null }[];
};

type OpenMeteo = {
  hourly?: {
    time?: number[];
    temperature_2m?: (number | null)[];
    precipitation_probability?: (number | null)[];
    precipitation?: (number | null)[];
  };
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function toTrend(place: string, body: OpenMeteo): HourlyTrend {
  const h = body.hourly;
  if (!h?.time?.length) throw new Error("no hours in the response");
  return {
    place,
    hours: h.time.map((t, i) => ({
      at: new Date(t * 1000).toISOString(),
      temp_f: num(h.temperature_2m?.[i]),
      precip_chance: num(h.precipitation_probability?.[i]),
      precip_in: num(h.precipitation?.[i]),
    })),
  };
}

export function hourlyUrl(lat: number, lon: number) {
  const q = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: "temperature_2m,precipitation_probability,precipitation",
    temperature_unit: "fahrenheit",
    precipitation_unit: "inch",
    timeformat: "unixtime",
    past_hours: "6",
    forecast_hours: "48",
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

export async function collectHourly(): Promise<{ places: (HourlyTrend | { place: string; error: string })[] }> {
  const places = await Promise.all(
    PLACES.map(async (p) => {
      try {
        return toTrend(p.key, await getJson<OpenMeteo>(hourlyUrl(p.lat, p.lon)));
      } catch (e) {
        return { place: p.key, error: (e as Error).message };
      }
    }),
  );
  if (places.every((s) => "error" in s)) throw new Error("Open-Meteo answered for no place");
  return { places };
}
