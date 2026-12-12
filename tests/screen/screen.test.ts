import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as screenGET } from "@/app/api/v1/screen/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { summarize } from "@/collectors/forecast";
import { senderName } from "@/collectors/mail";
import { recordError, recordOk } from "@/collectors/state";
import { toReading } from "@/collectors/weather";
import { judgeTraefik, judgeVps, memAvailable } from "@/collectors/host";
import { hourlyUrl, toTrend } from "@/collectors/hourly";
import { appName, parseExpiry, pickRuns } from "@/collectors/pipelines";
import { summarize as summarizeMarket } from "@/collectors/markets";
import { buildScreen, pickTasks, todayIn } from "@/screen/build";
import { addProject, addTask } from "@/tasks/service";
import { ACTOR, closeDb, db, resetDb, TOKEN } from "../helpers";

const READ = "r".repeat(40);

beforeEach(resetDb);
afterAll(closeDb);

const get = (token?: string) =>
  screenGET(new Request("http://localhost/api/v1/screen", { headers: token ? { authorization: `Bearer ${token}` } : {} }));

describe("GET /api/v1/screen", () => {
  it("needs a token, and takes a read-only one", async () => {
    expect((await get()).status).toBe(401);
    expect((await get("x".repeat(40))).status).toBe(401);
    expect((await get(READ)).status).toBe(200);
    expect((await get(TOKEN)).status).toBe(200);
  });

  it("refuses the read-only token on /mcp", async () => {
    const res = await mcpPOST(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${READ}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns every panel, marks missing collectors stale, and stays small", async () => {
    await addProject(db(), { slug: "helm", name: "Helm" });
    await addTask(db(), { title: "Late", due_on: "2026-01-01", project: "helm" }, ACTOR);
    await recordOk(db(), "weather", { stations: [] });
    await recordError(db(), "mail", "not configured");
    const res = await get(READ);
    const body = await res.json();
    expect(Object.keys(body.panels).sort()).toEqual(["forecast", "host", "hourly", "mail", "markets", "pipelines", "projects", "systems", "tasks", "weather"]);
    expect(body.panels.weather).toMatchObject({ stale: false, error: null });
    expect(body.panels.mail).toMatchObject({ stale: true, error: "not configured", data: null });
    expect(body.panels.systems).toMatchObject({ stale: true, data: null });
    expect(body.panels.tasks.data.counts).toMatchObject({ open: 1, overdue: 1 });
    expect(body.panels.projects.data[0]).toMatchObject({ slug: "helm", open_tasks: 1, overdue: 1 });
    expect(JSON.stringify(body).length).toBeLessThan(50_000);
  });

  it("lists projects in Jay's order, not by urgency", async () => {
    for (const slug of ["calm", "busy"]) await addProject(db(), { slug, name: slug });
    await addTask(db(), { title: "Late", due_on: "2026-01-01", project: "busy" }, ACTOR);
    const s = await buildScreen(db());
    expect(s.panels.projects.data?.map((p) => p.slug)).toEqual(["calm", "busy"]);
  });

  it("keeps the last good data when a collector fails", async () => {
    await recordOk(db(), "systems", { checks: [{ app: "a" }] });
    await recordError(db(), "systems", new Error("boom"));
    const s = await buildScreen(db());
    expect(s.panels.systems).toMatchObject({ data: { checks: [{ app: "a" }] }, error: "boom", stale: false });
  });
});

describe("pickTasks", () => {
  const t = (title: string, due_on: string | null, priority: string | null = null) =>
    ({ id: title, title, due_on, priority, project: null, tags: [] }) as never;

  it("orders overdue, today, high priority, then every other open task by due date", () => {
    const r = pickTasks([t("later", "2026-12-30"), t("hi", null, "high"), t("today", "2026-12-11"), t("late", "2026-12-01"), t("plain", null)], "2026-12-11");
    expect(r.tasks.map((x) => [x.title, x.bucket])).toEqual([
      ["late", "overdue"],
      ["today", "today"],
      ["hi", "priority"],
      ["later", null],
      ["plain", null],
    ]);
    expect(r.counts).toEqual({ open: 5, overdue: 1, today: 1, priority: 1 });
  });

  it("uses Jay's calendar day, not UTC", () => {
    expect(todayIn("America/New_York", new Date("2026-12-12T03:00:00Z"))).toBe("2026-12-11");
  });
});

describe("collectors' parsing", () => {
  it("works out the S&P 500's change from the previous close, with the daily closes", () => {
    const day = (d: string) => Date.parse(`${d}T14:30:00Z`) / 1000;
    const m = summarizeMarket({
      chart: {
        result: [
          {
            meta: { symbol: "^GSPC", shortName: "S&P 500", regularMarketPrice: 7119.05, regularMarketTime: day("2026-12-11") },
            timestamp: [day("2026-12-09"), day("2026-12-10"), day("2026-12-11")],
            indicators: { quote: [{ close: [7258.07, null, 7046.57] }] },
          },
        ],
        error: null,
      },
    });
    expect(m).toMatchObject({ price: 7119.05, prev_close: 7258.07, change: -139.02, change_pct: -1.92 });
    expect(m.closes).toEqual([
      { day: "2026-12-09", close: 7258.07 },
      { day: "2026-12-11", close: 7046.57 },
    ]);
    expect(() => summarizeMarket({ chart: { result: null, error: "x" } })).toThrow(/no chart/);
  });

  it("judges the VPS on disk, memory and the 5-minute load per core", () => {
    const base = { name: "tanzu2", cores: 2, load: [0.4, 0.8, 1] as [number, number, number], mem_total_mb: 8000, mem_available_mb: 4000, disk_total_gb: 96, disk_free_gb: 37, uptime_s: 1 };
    expect(judgeVps(base)).toMatchObject({ level: "ok", problems: [] });
    expect(judgeVps({ ...base, disk_free_gb: 10 })).toMatchObject({ level: "warn", problems: ["disk 90% full"] });
    expect(judgeVps({ ...base, mem_available_mb: 300, load: [9, 7, 5] })).toMatchObject({ level: "bad", problems: ["300 MB memory left", "load 7.0 on 2 cores"] });
    expect(memAvailable("MemTotal: 8131468 kB\nMemFree: 1188968 kB\nMemAvailable: 4293668 kB\n")).toBe(4293668 * 1024);
  });

  it("counts Traefik's routes and flags rejected ones as a warning", () => {
    const ok = judgeTraefik({ http: { routers: { total: 27, warnings: 0, errors: 0 }, services: { total: 16 } } }, "3.1.2", 4);
    expect(ok).toMatchObject({ up: true, level: "ok", detail: "27 routes", version: "3.1.2" });
    expect(judgeTraefik({ http: { routers: { total: 27, errors: 1 } } }, null, 4)).toMatchObject({ level: "warn", detail: "27 routes · 1 errors" });
  });

  it("takes each repo's newest build and newest promotion", () => {
    const run = (path: string, status: string, conclusion: string | null, at: string) => ({ path, status, conclusion, created_at: at, updated_at: at, html_url: `u-${at}` });
    const r = pickRuns([
      run(".github/workflows/live-check.yml", "completed", "success", "5"),
      run(".github/workflows/ci.yml", "in_progress", null, "4"),
      run(".github/workflows/promote.yml", "completed", "failure", "3"),
      run(".github/workflows/build-push.yml", "completed", "success", "2"),
    ]);
    expect(r.build).toEqual({ state: "running", at: "4", url: "u-4" });
    expect(r.promote).toEqual({ state: "failure", at: "3", url: "u-3" });
    expect(pickRuns([]).promote).toBeNull();
  });

  it("reads deploy and production workflows as build and promotion", () => {
    const run = (path: string, at: string) => ({ path, status: "completed", conclusion: "success", created_at: at, updated_at: at, html_url: at });
    const r = pickRuns([run(".github/workflows/production.yml", "2"), run(".github/workflows/deploy.yml", "1")]);
    expect(r.build?.at).toBe("1");
    expect(r.promote?.at).toBe("2");
  });

  it("names apps after their repo, with the screen's aliases", () => {
    expect(appName("CooksCompanion")).toBe("umami");
    expect(appName("LLChub")).toBe("llchub");
    expect(appName("helm-server")).toBe("helm-server");
  });

  it("reads GitHub's token expiry header", () => {
    expect(parseExpiry("2027-12-11 05:00:00 UTC")).toBe("2027-12-11T05:00:00.000Z");
    expect(parseExpiry(null)).toBeNull();
    expect(parseExpiry("soon")).toBeNull();
  });

  it("turns Open-Meteo's hourly arrays into one row per hour", () => {
    const t = toTrend("warwick", {
      hourly: { time: [0, 3600], temperature_2m: [40.5, null], precipitation_probability: [10, 80], precipitation: [0, 0.12] },
    });
    expect(t.hours).toEqual([
      { at: "1970-01-01T00:00:00.000Z", temp_f: 40.5, precip_chance: 10, precip_in: 0 },
      { at: "1970-01-01T01:00:00.000Z", temp_f: null, precip_chance: 80, precip_in: 0.12 },
    ]);
    expect(() => toTrend("x", {})).toThrow(/no hours/);
    expect(hourlyUrl(41.7, -71.47)).toMatch(/past_hours=6&forecast_hours=48/);
  });


  it("keeps only the weather fields it needs, never the passkey", () => {
    const r = toReading("warwick", { dateutc: 0, tempf: 40, hl: { tempf: { h: 45, l: 30 } }, PASSKEY: "secret", ip: "1.2.3.4" } as never);
    expect(r).toMatchObject({ place: "warwick", temp_f: 40, high_f: 45, low_f: 30, read_at: "1970-01-01T00:00:00.000Z" });
    expect(JSON.stringify(r)).not.toMatch(/secret|1\.2\.3\.4/);
  });

  it("summarizes the NWS periods into high, low and rain chance", () => {
    const p = (name: string, isDaytime: boolean, temperature: number, rain: number | null) => ({
      name,
      startTime: `start-${name}`,
      endTime: `end-${name}`,
      isDaytime,
      temperature,
      probabilityOfPrecipitation: { value: rain },
      shortForecast: name,
    });
    expect(summarize("x", [p("Today", true, 44, 20), p("Tonight", false, 30, 60), p("Sat", true, 50, 0)])).toMatchObject({
      high_f: 44,
      low_f: 30,
      rain_chance: 60,
      summary: "Today",
      periods: [
        { name: "Today", start: "start-Today", end: "end-Today", temp_f: 44 },
        { name: "Tonight", start: "start-Tonight", end: "end-Tonight", temp_f: 30 },
        { name: "Sat", start: "start-Sat", end: "end-Sat", temp_f: 50 },
      ].map((x) => expect.objectContaining(x)),
    });
  });

  it("shows a sender's name rather than the address", () => {
    expect(senderName('"Dana Smith" <dana@example.com>')).toBe("Dana Smith");
    expect(senderName("bob@example.com")).toBe("bob@example.com");
  });
});
