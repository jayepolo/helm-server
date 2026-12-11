import { getJson } from "./http";
import { PLACES } from "./places";

// WX-01/WX-02: current readings from the public feed behind the
// ambientweather.net dashboards. No key. The feed is undocumented, so every
// field is optional, and only the fields below are kept: the records also
// carry the station's PASSKEY and IP, which are never stored.

type AwnRecord = {
  dateutc?: number;
  tempf?: number;
  feelsLike?: number;
  humidity?: number;
  windspeedmph?: number;
  windgustmph?: number;
  winddir?: number;
  dailyrainin?: number;
  hl?: { tempf?: { h?: number; l?: number } };
};

export type StationReading = {
  place: string;
  read_at: string | null;
  temp_f: number | null;
  feels_like_f: number | null;
  humidity: number | null;
  wind_mph: number | null;
  gust_mph: number | null;
  wind_dir: number | null;
  rain_today_in: number | null;
  high_f: number | null;
  low_f: number | null;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function toReading(place: string, d: AwnRecord): StationReading {
  return {
    place,
    read_at: typeof d.dateutc === "number" ? new Date(d.dateutc).toISOString() : null,
    temp_f: num(d.tempf),
    feels_like_f: num(d.feelsLike),
    humidity: num(d.humidity),
    wind_mph: num(d.windspeedmph),
    gust_mph: num(d.windgustmph),
    wind_dir: num(d.winddir),
    rain_today_in: num(d.dailyrainin),
    high_f: num(d.hl?.tempf?.h),
    low_f: num(d.hl?.tempf?.l),
  };
}

export async function collectWeather(): Promise<{ stations: (StationReading | { place: string; error: string })[] }> {
  const stations = await Promise.all(
    PLACES.map(async (p) => {
      try {
        const body = await getJson<{ data?: { lastData?: AwnRecord }[] }>(
          `https://lightning.ambientweather.net/devices?public.slug=${p.station}`,
        );
        const last = body.data?.[0]?.lastData;
        if (!last) throw new Error("no reading in the feed");
        return toReading(p.key, last);
      } catch (e) {
        return { place: p.key, error: (e as Error).message };
      }
    }),
  );
  if (stations.every((s) => "error" in s)) throw new Error("no station answered");
  return { stations };
}
