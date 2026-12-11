import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ConflictError, InvalidStateError, NotFoundError } from "@/tasks/errors";
import {
  addProject,
  addTask,
  completeTask,
  dropTask,
  getTask,
  listProjects,
  listTasks,
  reopenTask,
  reorderProjects,
  updateTask,
} from "@/tasks/service";
import { ACTOR, closeDb, db, resetDb } from "../helpers";

beforeEach(resetDb);
afterAll(closeDb);

describe("addTask", () => {
  it("creates an open task at version 1 and logs it", async () => {
    const t = await addTask(db(), { title: "  Renew passport  ", due_on: "2026-12-20", tags: ["#Errands", "errands"] }, ACTOR);
    expect(t).toMatchObject({ title: "Renew passport", status: "open", version: 1, due_on: "2026-12-20", tags: ["errands"] });
    const full = await getTask(db(), t.id);
    expect(full.history).toHaveLength(1);
    expect(full.history[0]).toMatchObject({ kind: "created", actor: ACTOR, version_after: 1 });
  });

  it("files a task under a known project and refuses an unknown one", async () => {
    await addProject(db(), { slug: "helm", name: "Helm" });
    const t = await addTask(db(), { title: "Write CI", project: "helm" }, ACTOR);
    expect(t.project).toBe("helm");
    await expect(addTask(db(), { title: "x", project: "nope" }, ACTOR)).rejects.toThrow(/known projects: helm/);
  });

  it("rejects a blank title and an impossible date", async () => {
    await expect(addTask(db(), { title: "   " }, ACTOR)).rejects.toThrow();
    await expect(addTask(db(), { title: "x", due_on: "2026-02-30" }, ACTOR)).rejects.toThrow(/real calendar day/);
  });
});

describe("updateTask", () => {
  it("applies a patch, bumps the version and logs only what changed", async () => {
    const t = await addTask(db(), { title: "Call plumber", priority: "low" }, ACTOR);
    const u = await updateTask(db(), t.id, 1, { priority: "high", notes: "Leak under sink", title: "Call plumber" }, ACTOR);
    expect(u).toMatchObject({ version: 2, priority: "high", notes: "Leak under sink" });
    const { history } = await getTask(db(), t.id);
    expect(history[0].kind).toBe("updated");
    expect(Object.keys(history[0].changes).sort()).toEqual(["notes", "priority"]);
    expect(history[0].changes.priority).toEqual({ from: "low", to: "high" });
  });

  it("clears a field set to null", async () => {
    const t = await addTask(db(), { title: "x", due_on: "2026-12-31" }, ACTOR);
    const u = await updateTask(db(), t.id, 1, { due_on: null }, ACTOR);
    expect(u.due_on).toBeNull();
  });

  it("refuses an edit made against an old version", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    await updateTask(db(), t.id, 1, { notes: "first" }, ACTOR);
    const err = await updateTask(db(), t.id, 1, { notes: "second" }, ACTOR).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.currentVersion).toBe(2);
    expect((await getTask(db(), t.id)).notes).toBe("first");
  });

  it("lets exactly one of two simultaneous edits win", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    const results = await Promise.allSettled([
      updateTask(db(), t.id, 1, { notes: "a" }, ACTOR),
      updateTask(db(), t.id, 1, { notes: "b" }, ACTOR),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")[0]).toMatchObject({ reason: expect.any(ConflictError) });
  });

  it("refuses an empty patch and an unknown task", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    await expect(updateTask(db(), t.id, 1, {}, ACTOR)).rejects.toThrow(/nothing to change/);
    await expect(updateTask(db(), "00000000-0000-4000-8000-000000000000", 1, { notes: "y" }, ACTOR)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getTask(db(), "not-a-uuid")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("status changes", () => {
  it("completes, reopens and drops with timestamps and events", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    const done = await completeTask(db(), t.id, ACTOR);
    expect(done).toMatchObject({ status: "done", version: 2 });
    expect(done.completed_at).not.toBeNull();
    await expect(completeTask(db(), t.id, ACTOR)).rejects.toBeInstanceOf(InvalidStateError);

    const open = await reopenTask(db(), t.id, ACTOR);
    expect(open).toMatchObject({ status: "open", completed_at: null, version: 3 });

    const dropped = await dropTask(db(), t.id, ACTOR, { reason: "not needed" });
    expect(dropped).toMatchObject({ status: "dropped", completed_at: null, version: 4 });
    expect(dropped.dropped_at).not.toBeNull();

    const { history } = await getTask(db(), t.id);
    expect(history.map((h) => h.kind)).toEqual(["dropped", "reopened", "completed", "created"]);
    expect(history[0].changes.reason).toBe("not needed");
  });

  it("checks the version when one is passed", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    await updateTask(db(), t.id, 1, { notes: "n" }, ACTOR);
    await expect(completeTask(db(), t.id, ACTOR, 1)).rejects.toBeInstanceOf(ConflictError);
    await expect(completeTask(db(), t.id, ACTOR, 2)).resolves.toMatchObject({ status: "done" });
  });
});

describe("listTasks", () => {
  it("lists open tasks soonest due first, undated last, then by priority", async () => {
    await addTask(db(), { title: "undated high", priority: "high" }, ACTOR);
    await addTask(db(), { title: "later", due_on: "2026-12-30" }, ACTOR);
    await addTask(db(), { title: "sooner low", due_on: "2026-12-15", priority: "low" }, ACTOR);
    await addTask(db(), { title: "sooner highest", due_on: "2026-12-15", priority: "highest" }, ACTOR);
    const done = await addTask(db(), { title: "finished" }, ACTOR);
    await completeTask(db(), done.id, ACTOR);

    const titles = (await listTasks(db())).map((t) => t.title);
    expect(titles).toEqual(["sooner highest", "sooner low", "later", "undated high"]);
    expect((await listTasks(db(), { status: "done" })).map((t) => t.title)).toEqual(["finished"]);
    expect(await listTasks(db(), { status: "all" })).toHaveLength(5);
  });

  it("filters by project, tag, due date and text", async () => {
    await addProject(db(), { slug: "home", name: "Home" });
    await addTask(db(), { title: "Fix gutter", project: "home", tags: ["house"], due_on: "2026-12-12" }, ACTOR);
    await addTask(db(), { title: "Book flights", notes: "Salt Lake, ski week", due_on: "2027-01-05" }, ACTOR);

    expect((await listTasks(db(), { project: "home" })).map((t) => t.title)).toEqual(["Fix gutter"]);
    expect((await listTasks(db(), { tag: "#House" })).map((t) => t.title)).toEqual(["Fix gutter"]);
    expect((await listTasks(db(), { due_on_or_before: "2026-12-31" })).map((t) => t.title)).toEqual(["Fix gutter"]);
    expect((await listTasks(db(), { search: "ski" })).map((t) => t.title)).toEqual(["Book flights"]);
    expect(await listTasks(db(), { search: "%" })).toHaveLength(0);
  });
});

describe("projects", () => {
  it("counts open tasks and refuses a duplicate slug", async () => {
    await addProject(db(), { slug: "helm", name: "Helm" });
    await addTask(db(), { title: "a", project: "helm" }, ACTOR);
    const b = await addTask(db(), { title: "b", project: "helm" }, ACTOR);
    await completeTask(db(), b.id, ACTOR);
    expect(await listProjects(db())).toEqual([{ slug: "helm", name: "Helm", status: "active", open_tasks: 1 }]);
    await expect(addProject(db(), { slug: "helm", name: "Again" })).rejects.toBeInstanceOf(InvalidStateError);
  });

  it("keeps Jay's order: new projects go last, reorder moves the named ones first", async () => {
    for (const slug of ["zeta", "alpha", "mid"]) await addProject(db(), { slug, name: slug });
    const slugs = async () => (await listProjects(db())).map((p) => p.slug);
    expect(await slugs()).toEqual(["zeta", "alpha", "mid"]);
    expect(await reorderProjects(db(), { slugs: ["mid", "zeta"] })).toEqual(["mid", "zeta", "alpha"]);
    expect(await slugs()).toEqual(["mid", "zeta", "alpha"]);
    await addProject(db(), { slug: "new", name: "New" });
    expect(await slugs()).toEqual(["mid", "zeta", "alpha", "new"]);
  });

  it("refuses an unknown or repeated slug and changes nothing", async () => {
    for (const slug of ["a", "b"]) await addProject(db(), { slug, name: slug });
    await expect(reorderProjects(db(), { slugs: ["b", "nope"] })).rejects.toBeInstanceOf(NotFoundError);
    await expect(reorderProjects(db(), { slugs: ["b", "b"] })).rejects.toThrow(/only once/);
    expect((await listProjects(db())).map((p) => p.slug)).toEqual(["a", "b"]);
  });
});

describe("database rules", () => {
  it("refuses to change or delete history, even for the app role", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    const app = new Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    try {
      await expect(app.query("UPDATE task_events SET actor = 'someone else'")).rejects.toThrow();
      await expect(app.query("DELETE FROM task_events")).rejects.toThrow();
      await expect(app.query("DELETE FROM tasks WHERE id = $1", [t.id])).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });

  it("refuses a done task with no completion time", async () => {
    const t = await addTask(db(), { title: "x" }, ACTOR);
    const app = new Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    try {
      await expect(app.query("UPDATE tasks SET status = 'done' WHERE id = $1", [t.id])).rejects.toThrow(/tasks_status_timestamps/);
    } finally {
      await app.end();
    }
  });
});
