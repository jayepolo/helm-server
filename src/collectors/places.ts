// The three places on the Today panel (charter decision 2). Station ids are
// the public ambientweather.net dashboard ids; Weld's is a neighbor's station,
// shown only on Jay's own screen. Coordinates are rounded to the town, for the
// National Weather Service forecast.
export const PLACES = [
  { key: "warwick", label: "Warwick", note: "Home", tz: "America/New_York", station: "d995c9f575f22e9586cbfc521689b50c", lat: 41.7, lon: -71.47 },
  { key: "weld", label: "Weld", note: "Lake house", tz: "America/New_York", station: "bf4d65babaa4ba74ba6396cda9837a2b", lat: 44.7, lon: -70.43 },
  { key: "huntsville", label: "Huntsville", note: "Ski house", tz: "America/Denver", station: "1e347ba03f8b7c1a994536706f586518", lat: 41.26, lon: -111.77 },
] as const;

export type PlaceKey = (typeof PLACES)[number]["key"];
