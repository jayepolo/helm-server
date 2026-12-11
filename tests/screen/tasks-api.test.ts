import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as actionPOST } from "@/app/api/v1/tasks/[id]/[action]/route";
import { PUT as orderPUT } from "@/app/api/v1/projects/order/route";
import { PATCH } from "@/app/api/v1/tasks/[id]/route";
import { addProject, addTask, getTask, listProjects } from "@/tasks/service";
import { ACTOR, closeDb, db, resetDb, TOKEN } from "../helpers";

// The dashboard's token is "dashboard" in HELM_READ_TOKENS (tests/setup-env.ts).
const DASH = "r".repeat(40);

beforeEach(resetDb);
afterAll(closeDb);

const req = (method: string, token: string | null, body: unknown) =>
  new Request("http://localhost/api/v1/tasks/x", {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const act = (id: string, action: string, token: string | null, body: unknown = {}) =>
  actionPOST(req("POST", token, body), { params: Promise.resolve({ id, action }) });
const patch = (id: string, token: string | null, body: unknown) => PATCH(req("PATCH", token, body), { params: Promise.resolve({ id }) });

describe("REST task writes", () => {
  it("lets the dashboard token complete and reopen, recording it as the actor", async () => {
    const t = await addTask(db(), { title: "Call plumber" }, ACTOR);
    const done = await act(t.id, "complete", DASH);
    expect(done.status).toBe(200);
    expect((await done.json()).task.status).toBe("done");
    expect((await act(t.id, "complete", DASH)).status).toBe(409);
    expect((await act(t.id, "reopen", DASH)).status).toBe(200);
    const h = await getTask(db(), t.id);
    expect(h.history.map((e) => [e.kind, e.actor])).toContainEqual(["completed", "dashboard"]);
  });

  it("edits with a version and refuses a stale one", async () => {
    const t = await addTask(db(), { title: "Renew" }, ACTOR);
    const ok = await patch(t.id, DASH, { version: t.version, patch: { due_on: "2026-12-20", priority: "high" } });
    expect(ok.status).toBe(200);
    expect((await ok.json()).task).toMatchObject({ due_on: "2026-12-20", priority: "high" });
    const stale = await patch(t.id, DASH, { version: t.version, patch: { priority: "low" } });
    expect(stale.status).toBe(409);
    expect((await stale.json()).version).toBe(t.version + 1);
  });

  it("drops with a reason, accepts the full token, and refuses no token or a bad action", async () => {
    const t = await addTask(db(), { title: "Old idea" }, ACTOR);
    expect((await act(t.id, "drop", null)).status).toBe(401);
    expect((await act(t.id, "delete", DASH)).status).toBe(400);
    const dropped = await act(t.id, "drop", TOKEN, { reason: "not needed" });
    expect((await dropped.json()).task.status).toBe("dropped");
    expect((await act("00000000-0000-0000-0000-000000000000", "complete", DASH)).status).toBe(404);
  });
});

describe("REST project order", () => {
  it("lets the dashboard token set the order, and refuses bad input", async () => {
    for (const slug of ["a", "b", "c"]) await addProject(db(), { slug, name: slug });
    const ok = await orderPUT(req("PUT", DASH, { slugs: ["c", "a"] }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).order).toEqual(["c", "a", "b"]);
    expect((await listProjects(db())).map((p) => p.slug)).toEqual(["c", "a", "b"]);
    expect((await orderPUT(req("PUT", null, { slugs: ["a"] }))).status).toBe(401);
    expect((await orderPUT(req("PUT", DASH, { slugs: ["zzz"] }))).status).toBe(404);
    expect((await orderPUT(req("PUT", DASH, { slugs: [] }))).status).toBe(400);
  });
});
