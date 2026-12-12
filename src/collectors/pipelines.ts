import { env } from "@/lib/env";
import { getJson } from "./http";
import { NotConfigured } from "./mail";

// CI/CD: per app, its latest build on main, its latest promotion to prod,
// and whether its self-hosted runner is online. From the GitHub API with a
// read-only fine-grained token (GITHUB_STATUS_TOKEN: Actions read and
// Administration read on these repos); without it the panel says
// "not configured".

export const PIPELINES = [
  { app: "helm-dashboard", repo: "jayepolo/helm-dashboard" },
  { app: "helm-server", repo: "jayepolo/helm-server" },
  { app: "llchub", repo: "jayepolo/LLChub" },
  { app: "seconded", repo: "jayepolo/seconded" },
  { app: "taxbot", repo: "jayepolo/taxbot" },
  { app: "umami", repo: "jayepolo/CooksCompanion" },
] as const;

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

const isBuild = (path: string) => /\/(ci|build[^/]*)\.ya?ml$/.test(path);
const isPromote = (path: string) => /\/promote\.ya?ml$/.test(path);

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

async function one(p: (typeof PIPELINES)[number], token: string): Promise<PipelineStatus> {
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  try {
    const [runs, runners] = await Promise.all([
      getJson<{ workflow_runs: Run[] }>(`https://api.github.com/repos/${p.repo}/actions/runs?branch=main&per_page=40&exclude_pull_requests=true`, { headers }),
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
  const pipelines = await Promise.all(PIPELINES.map((p) => one(p, token)));
  if (pipelines.every((p) => p.error)) throw new Error(pipelines[0].error ?? "GitHub answered for no repo");
  return { pipelines };
}
