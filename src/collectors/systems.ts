import { USER_AGENT } from "./http";

// HLTH-01: each Tanzu app's staging and prod health, read over the internal
// dokploy-network (helm-server is on it), so Cloudflare Access is never in
// the way. Names are Dokploy's service/container names; when Dokploy renames
// one (a service is re-created), update it here.
//
// "up" means the app answered. Taxbot answers 403 without an Access token,
// which still proves it is running; it just reports no version.
export const SYSTEMS = [
  { app: "helm-server", env: "prod", url: "http://helm-server-prod:3000/api/health" },
  { app: "helm-server", env: "staging", url: "http://helm-server-staging:3000/api/health" },
  { app: "seconded", env: "prod", url: "http://seconded-prod-wl4h8n-app-1:3000/api/health" },
  { app: "seconded", env: "staging", url: "http://seconded-staging-sitc4k-app-1:3000/api/health" },
  { app: "llchub", env: "prod", url: "http://llchub-prod-jaumwx:3000/api/health" },
  { app: "llchub", env: "staging", url: "http://llchub-6gc6h3:3000/api/health" },
  { app: "umami", env: "prod", url: "http://umami-prod-usjeup-app-1:3000/api/health" },
  { app: "umami", env: "staging", url: "http://umami-staging-ey2qe4-app-1:3000/api/health" },
  { app: "taxbot", env: "prod", url: "http://taxbot-aept4t:3000/api/health", upStatuses: [403] },
  { app: "taxbot", env: "staging", url: "http://taxbot-staging-0vgcca:3000/api/health", upStatuses: [403] },
  { app: "infisical", env: "prod", url: "http://infisical-nkysej-backend-1:8080/api/status" },
  { app: "helm-dashboard", env: "prod", url: "http://helm-dashboard-prod:3000/api/health" },
  { app: "helm-dashboard", env: "staging", url: "http://helm-dashboard-staging:3000/api/health" },
] as const satisfies readonly { app: string; env: string; url: string; upStatuses?: readonly number[] }[];

export type SystemCheck = {
  app: string;
  env: string;
  up: boolean;
  status: number | null;
  version: string | null;
  ms: number | null;
  error: string | null;
};

export async function checkOne(t: (typeof SYSTEMS)[number]): Promise<SystemCheck> {
  const started = Date.now();
  try {
    const res = await fetch(t.url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(5_000), redirect: "manual" });
    const ms = Date.now() - started;
    const allowed: readonly number[] = "upStatuses" in t ? t.upStatuses : [];
    const up = res.ok || allowed.includes(res.status);
    let version: string | null = null;
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { version?: unknown } | null;
      version = typeof body?.version === "string" ? body.version : null;
    }
    return { app: t.app, env: t.env, up, status: res.status, version, ms, error: up ? null : `answered ${res.status}` };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { app: t.app, env: t.env, up: false, status: null, version: null, ms: null, error: err.cause?.code ?? err.name ?? "unreachable" };
  }
}

export async function collectSystems() {
  return { checks: await Promise.all(SYSTEMS.map(checkOne)) };
}
