import type { Db } from "@/db/client";
import { COLLECTORS, type CollectorName } from "@/collectors/runner";
import { PLACES } from "@/collectors/places";
import { readStates } from "@/collectors/state";
import { listProjects, listTasks, type TaskView } from "@/tasks/service";

// SCREEN-01: everything the dashboard shows, every panel with its freshness,
// in one response. Read-only. Collector panels come from collector_state;
// tasks and projects are read live.

export const TZ = "America/New_York";

export type Panel<T> = {
  data: T | null;
  ok_at: string | null; // when the data was last read successfully
  error: string | null; // the last error, if the last run failed
  stale: boolean; // older than the collector's expected interval allows
};

export function todayIn(tz: string, now = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

type ScreenTask = Pick<TaskView, "id" | "version" | "title" | "priority" | "due_on" | "project" | "tags"> & {
  // null: open, but not overdue, due today or high priority.
  bucket: "overdue" | "today" | "priority" | null;
};

const HIGH = new Set(["highest", "high"]);
const RANK: Record<string, number> = { highest: 0, high: 1, medium: 2, low: 4, lowest: 5 };

// TASK-01: every open task (Jay lists them all under their projects),
// overdue first, then due today, then high priority, then the rest by due
// date. bucket marks the ones that need attention; counts cover only those.
export function pickTasks(open: TaskView[], today: string, limit = 200) {
  const out: ScreenTask[] = [];
  for (const t of open) {
    const bucket = t.due_on && t.due_on < today ? "overdue" : t.due_on === today ? "today" : t.priority && HIGH.has(t.priority) ? "priority" : null;
    out.push({ id: t.id, version: t.version, title: t.title, priority: t.priority, due_on: t.due_on, project: t.project, tags: t.tags, bucket });
  }
  const order = { overdue: 0, today: 1, priority: 2 };
  const rank = (b: ScreenTask["bucket"]) => (b ? order[b] : 3);
  out.sort(
    (a, b) =>
      rank(a.bucket) - rank(b.bucket) ||
      (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") ||
      (RANK[a.priority ?? ""] ?? 3) - (RANK[b.priority ?? ""] ?? 3) ||
      a.title.localeCompare(b.title),
  );
  return {
    counts: {
      open: open.length,
      overdue: out.filter((t) => t.bucket === "overdue").length,
      today: out.filter((t) => t.bucket === "today").length,
      priority: out.filter((t) => t.bucket === "priority").length,
    },
    tasks: out.slice(0, limit),
  };
}

export async function buildScreen(db: Db, now = new Date()) {
  const [states, open, projects] = await Promise.all([readStates(db), listTasks(db, { status: "open", limit: 200 }), listProjects(db)]);
  const today = todayIn(TZ, now);

  const panel = (name: CollectorName): Panel<unknown> => {
    const s = states.get(name);
    const okAt = s?.okAt ?? null;
    return {
      data: s?.data ?? null,
      ok_at: okAt?.toISOString() ?? null,
      error: s?.error ?? null,
      stale: !okAt || now.getTime() - okAt.getTime() > COLLECTORS[name].staleAfter,
    };
  };
  const live = <T,>(data: T): Panel<T> => ({ data, ok_at: now.toISOString(), error: null, stale: false });

  const overdueBy = new Map<string, number>();
  const dueTodayBy = new Map<string, number>();
  for (const t of open) {
    if (!t.project || !t.due_on) continue;
    if (t.due_on < today) overdueBy.set(t.project, (overdueBy.get(t.project) ?? 0) + 1);
    else if (t.due_on === today) dueTodayBy.set(t.project, (dueTodayBy.get(t.project) ?? 0) + 1);
  }

  return {
    generated_at: now.toISOString(),
    today,
    time_zone: TZ,
    places: PLACES.map(({ key, label, note, tz }) => ({ key, label, note, tz })),
    panels: {
      weather: panel("weather"),
      forecast: panel("forecast"),
      hourly: panel("hourly"),
      systems: panel("systems"),
      host: panel("host"),
      pipelines: panel("pipelines"),
      mail: panel("mail"),
      markets: panel("markets"),
      tasks: live(pickTasks(open, today)),
      // In Jay's own order (projects.position), as listProjects returns it.
      projects: live(
        projects
          .filter((p) => p.status === "active")
          .map((p) => ({
            slug: p.slug,
            name: p.name,
            open_tasks: p.open_tasks,
            overdue: overdueBy.get(p.slug) ?? 0,
            due_today: dueTodayBy.get(p.slug) ?? 0,
          })),
      ),
    },
  };
}

export type Screen = Awaited<ReturnType<typeof buildScreen>>;
