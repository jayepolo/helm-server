import { readFile, statfs } from "node:fs/promises";
import os from "node:os";
import { USER_AGENT } from "./http";

// INFRA: the Hostinger VPS (tanzu2) and the Tanzu platform (Dokploy and its
// Traefik), as helm-server sees them from its container on that VPS.
//
// The container shares the host's kernel, so load, memory and uptime are the
// VPS's own, and "/" is the overlay on the VPS's root disk. Dokploy and
// Traefik answer over dokploy-network with no credentials: Dokploy's
// /api/health and Traefik's read-only API (:8080), which counts the routes it
// serves and any it rejected.

export const DOKPLOY_HEALTH = "http://dokploy:3000/api/health";
export const TRAEFIK_API = "http://dokploy-traefik:8080/api";

export type Level = "ok" | "warn" | "bad";

export type VpsHealth = {
  name: string;
  level: Level;
  problems: string[];
  cores: number;
  load: [number, number, number];
  mem_total_mb: number;
  mem_available_mb: number;
  disk_total_gb: number;
  disk_free_gb: number;
  uptime_s: number;
};

export type ServiceHealth = { name: string; up: boolean; level: Level; ms: number | null; version: string | null; detail: string | null; error: string | null };

const worst = (levels: Level[]): Level => (levels.includes("bad") ? "bad" : levels.includes("warn") ? "warn" : "ok");

// MemAvailable (what can be had without swapping), not MemFree: the page
// cache makes MemFree look alarming on a healthy box.
export function memAvailable(meminfo: string): number | null {
  const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(meminfo);
  return m ? Number(m[1]) * 1024 : null;
}

export function judgeVps(v: Omit<VpsHealth, "level" | "problems">): VpsHealth {
  const problems: string[] = [];
  const levels: Level[] = [];
  const check = (value: number, warnAt: number, badAt: number, problem: string, lowIsBad = false) => {
    const bad = lowIsBad ? value < badAt : value >= badAt;
    const warn = lowIsBad ? value < warnAt : value >= warnAt;
    if (!bad && !warn) return;
    levels.push(bad ? "bad" : "warn");
    problems.push(problem);
  };
  const diskUsed = 1 - v.disk_free_gb / v.disk_total_gb;
  check(diskUsed, 0.85, 0.95, `disk ${Math.round(diskUsed * 100)}% full`);
  check(v.mem_available_mb / v.mem_total_mb, 0.15, 0.05, `${v.mem_available_mb} MB memory left`, true);
  // The 5-minute load, so one busy build doesn't flap it.
  check(v.load[1] / v.cores, 1.5, 3, `load ${v.load[1].toFixed(1)} on ${v.cores} cores`);
  return { ...v, level: worst(levels), problems };
}

async function readVps(): Promise<VpsHealth> {
  const meminfo = await readFile("/proc/meminfo", "utf8").catch(() => "");
  const fsStat = await statfs("/");
  const gb = (blocks: number) => Math.round(((blocks * fsStat.bsize) / 1024 ** 3) * 10) / 10;
  const load = os.loadavg().map((l) => Math.round(l * 100) / 100) as [number, number, number];
  return judgeVps({
    name: "tanzu2",
    cores: os.cpus().length,
    load,
    mem_total_mb: Math.round(os.totalmem() / 1024 ** 2),
    mem_available_mb: Math.round((memAvailable(meminfo) ?? os.freemem()) / 1024 ** 2),
    disk_total_gb: gb(fsStat.blocks),
    disk_free_gb: gb(fsStat.bavail),
    uptime_s: Math.round(os.uptime()),
  });
}

async function getTimed(url: string) {
  const started = Date.now();
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(5_000) });
  return { res, ms: Date.now() - started };
}

const failed = (name: string, e: unknown): ServiceHealth => {
  const err = e as Error & { cause?: { code?: string } };
  return { name, up: false, level: "bad", ms: null, version: null, detail: null, error: err.cause?.code ?? err.message ?? "unreachable" };
};

async function checkDokploy(): Promise<ServiceHealth> {
  try {
    const { res, ms } = await getTimed(DOKPLOY_HEALTH);
    const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    const up = res.ok && body?.ok === true;
    return { name: "dokploy", up, level: up ? "ok" : "bad", ms, version: null, detail: null, error: up ? null : `answered ${res.status}` };
  } catch (e) {
    return failed("dokploy", e);
  }
}

type Counts = { total?: number; warnings?: number; errors?: number };
type Overview = { http?: { routers?: Counts; services?: Counts; middlewares?: Counts } };

// Traefik is up when its API answers; a router or service it rejected (a bad
// label on some app) is a warning, since everything else still routes.
export function judgeTraefik(o: Overview, version: string | null, ms: number): ServiceHealth {
  const parts = [o.http?.routers, o.http?.services, o.http?.middlewares];
  const errors = parts.reduce((n, c) => n + (c?.errors ?? 0), 0);
  const warnings = parts.reduce((n, c) => n + (c?.warnings ?? 0), 0);
  const routers = o.http?.routers?.total ?? 0;
  const detail = `${routers} routes` + (errors ? ` · ${errors} errors` : "") + (warnings ? ` · ${warnings} warnings` : "");
  return { name: "traefik", up: true, level: errors ? "warn" : "ok", ms, version, detail, error: null };
}

async function checkTraefik(): Promise<ServiceHealth> {
  try {
    const { res, ms } = await getTimed(`${TRAEFIK_API}/overview`);
    if (!res.ok) throw new Error(`answered ${res.status}`);
    const overview = (await res.json()) as Overview;
    const v = await getTimed(`${TRAEFIK_API}/version`)
      .then(({ res: r }) => r.json() as Promise<{ Version?: string }>)
      .catch(() => null);
    return judgeTraefik(overview, typeof v?.Version === "string" ? v.Version : null, ms);
  } catch (e) {
    return failed("traefik", e);
  }
}

export async function collectHost() {
  const [vps, dokploy, traefik] = await Promise.all([readVps(), checkDokploy(), checkTraefik()]);
  return { vps, tanzu: [dokploy, traefik] };
}
