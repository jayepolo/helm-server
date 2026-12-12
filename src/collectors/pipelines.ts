import { env } from "@/lib/env";
import { getJson, USER_AGENT } from "./http";
import { NotConfigured } from "./mail";

// CI/CD: per repo, its latest build on its default branch, its latest promotion to prod,
// and whether its self-hosted runner is online. From the GitHub API with a
// read-only fine-grained token (GITHUB_STATUS_TOKEN: Actions, Administration
// and Metadata read on all of Jay's repos); without it the panel says
// "not configured".
//
// Repos are discovered, not listed: every repo the token can see that isn't
// archived and has an active workflow. Discovery runs at most once an hour;
// the token's expiry date comes back with it, so the panel can warn ahead.

// Repos whose app goes by another name on the screen.
const APP_NAMES: Record<string, string> = { CooksCompanion: "umami" };
export const appName = (repo: string) => APP_NAMES[repo] ?? repo.toLowerCase();

const DISCOVER_EVERY = 60 * 60_000;
type Target = { repo: string; branch: string };
let discovered: { at: number; repos: Target[]; tokenExpires: string | null } | null = null;

type Run = { path: string; status: string; conclusion: string | null; created_at: string; updated_at: string; html_url: string };
type Runner = { name: string; status: string; busy: boolean };

export type RunSummary = { state: "success" | "failure" | "running" | "cancelled" | "other"; at: string; url: string } | null;
export type PipelineStatus = {
  app: string;
  repo: string;
  build: RunSummary;
  promote: RunSummary;
  runners: { name: string; online: boolean; busy: boolean }[];
  error: string | null;
};

const isBuild = (path: string) => /\/(ci|build[^/]*|deploy[^/]*|docker-publish|preview)\.ya?ml$/.test(path);
const isPromote = (path: string) => /\/(promote|production)\.ya?ml$/.test(path);

function summarize(run: Run | undefined): RunSummary {
  if (!run) return null;
  const state =
    run.status !== "completed"
      ? "running"
      : run.conclusion === "success"
        ? "success"
        : run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "startup_failure"
          ? "failure"
          : run.conclusion === "cancelled"
            ? "cancelled"
            : "other";
  return { state, at: run.status === "completed" ? run.updated_at : run.created_at, url: run.html_url };
}

// Runs come newest first; the first build and the first promotion win.
export function pickRuns(runs: Run[]) {
  return { build: summarize(runs.find((r) => isBuild(r.path))), promote: summarize(runs.find((r) => isPromote(r.path))) };
}

const ghHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": USER_AGENT,
});

// GitHub sends "2027-12-11 05:00:00 UTC"; keep it as ISO.
export function parseExpiry(header: string | null): string | null {
  if (!header) return null;
  const d = new Date(header.replace(" UTC", "Z").replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

type Repo = { name: string; full_name: string; archived: boolean; default_branch: string };

async function discover(token: string) {
  const repos: Repo[] = [];
  let tokenExpires: string | null = null;
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`https://api.github.com/user/repos?affiliation=owner&per_page=100&page=${page}`, {
      headers: ghHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`api.github.com answered ${res.status}`);
    tokenExpires = parseExpiry(res.headers.get("github-authentication-token-expiration"));
    const batch = (await res.json()) as Repo[];
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  const live = repos.filter((r) => !r.archived);
  const withWorkflows = await Promise.all(
    live.map(async (r) => {
      const w = await getJson<{ workflows: { state: string; path: string }[] }>(`https://api.github.com/repos/${r.full_name}/actions/workflows?per_page=100`, {
        headers: ghHeaders(token),
      }).catch(() => null);
      return w?.workflows.some((f) => f.state === "active" && f.path.startsWith(".github/")) ? { repo: r.full_name, branch: r.default_branch } : null;
    }),
  );
  return { repos: withWorkflows.filter((r): r is Target => r !== null), tokenExpires };
}

async function one({ repo, branch }: Target, token: string): Promise<PipelineStatus> {
  const p = { repo, app: appName(repo.split("/")[1]) };
  const headers = ghHeaders(token);
  try {
    const [runs, runners] = await Promise.all([
      getJson<{ workflow_runs: Run[] }>(`https://api.github.com/repos/${p.repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=40&exclude_pull_requests=true`, { headers }),
      getJson<{ runners: Runner[] }>(`https://api.github.com/repos/${p.repo}/actions/runners`, { headers }).catch(() => null),
    ]);
    return {
      app: p.app,
      repo: p.repo,
      ...pickRuns(runs.workflow_runs),
      runners: (runners?.runners ?? []).map((r) => ({ name: r.name, online: r.status === "online", busy: r.busy })),
      error: null,
    };
  } catch (e) {
    return { app: p.app, repo: p.repo, build: null, promote: null, runners: [], error: (e as Error).message };
  }
}

export async function collectPipelines() {
  const token = env().GITHUB_STATUS_TOKEN;
  if (!token) throw new NotConfigured("GitHub is not configured (GITHUB_STATUS_TOKEN)");
  if (!discovered || Date.now() - discovered.at > DISCOVER_EVERY) {
    discovered = { at: Date.now(), ...(await discover(token)) };
  }
  const all = await Promise.all(discovered.repos.map((r) => one(r, token)));
  if (all.length && all.every((p) => p.error)) {
    discovered = null; // look again next time; the token may have changed
    throw new Error(all[0].error ?? "GitHub answered for no repo");
  }
  // A repo whose workflows never built or promoted (only scans, or never ran)
  // has nothing to show.
  const pipelines = all.filter((p) => p.error || p.build || p.promote);
  return { pipelines, token_expires: discovered.tokenExpires };
}
