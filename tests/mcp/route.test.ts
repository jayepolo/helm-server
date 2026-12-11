import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/mcp/route";
import { getTask } from "@/tasks/service";
import { closeDb, db, resetDb, TOKEN } from "../helpers";

beforeEach(resetDb);
afterAll(closeDb);

let nextId = 1;

async function rpc(method: string, params: Record<string, unknown> = {}, token: string | null = TOKEN) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await POST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }),
  );
  return { status: res.status, body: res.status === 200 ? await res.json() : await res.text() };
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const { status, body } = await rpc("tools/call", { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result;
  return { isError: result.isError === true, text: result.content[0].text as string, data: result.structuredContent };
}

describe("/mcp", () => {
  it("refuses a missing or wrong token", async () => {
    expect((await rpc("tools/list", {}, null)).status).toBe(401);
    expect((await rpc("tools/list", {}, "x".repeat(40))).status).toBe(401);
  });

  it("answers initialize and lists the task tools", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "vitest", version: "1" },
    });
    expect(init.body.result.serverInfo.name).toBe("helm");
    expect(init.body.result.instructions).toMatch(/never deleted/);

    const { body } = await rpc("tools/list");
    const names = body.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual([
      "add_project",
      "add_task",
      "complete_task",
      "drop_task",
      "get_task",
      "list_projects",
      "list_tasks",
      "reopen_task",
      "update_task",
    ]);
  });

  it("adds, changes, completes and lists tasks, recording the token's name", async () => {
    const added = await call("add_task", { title: "Order firewood", due_on: "2026-12-14", tags: ["lakehouse"] });
    expect(added.isError).toBe(false);
    const id = added.data.id as string;

    const changed = await call("update_task", { id, version: 1, priority: "high" });
    expect(changed.data).toMatchObject({ priority: "high", version: 2 });

    const stale = await call("update_task", { id, version: 1, notes: "two cords" });
    expect(stale.isError).toBe(true);
    expect(stale.text).toMatch(/now version 2/);

    expect((await call("complete_task", { id })).data).toMatchObject({ status: "done" });
    expect((await call("list_tasks")).data.tasks).toEqual([]);
    expect((await call("list_tasks", { status: "done" })).data.tasks).toHaveLength(1);

    const { history } = await getTask(db(), id);
    expect(new Set(history.map((h) => h.actor))).toEqual(new Set(["test"]));
  });

  it("returns input mistakes and unknown ids as tool errors the caller can read", async () => {
    const bad = await call("add_task", { title: "x", due_on: "next tuesday" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/YYYY-MM-DD/);

    const missing = await call("get_task", { id: "00000000-0000-4000-8000-000000000000" });
    expect(missing).toMatchObject({ isError: true });
    expect(missing.text).toMatch(/not found/);

    const project = await call("add_task", { title: "x", project: "nope" });
    expect(project.text).toMatch(/add_project creates one/);
  });

  it("has no stream or session to open", async () => {
    expect(GET().status).toBe(405);
  });
});
