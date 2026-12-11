import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Db } from "@/db/client";
import { APP_VERSION } from "@/lib/app-version";
import { isExpectedError } from "@/tasks/errors";
import { addProjectInput, addTaskInput, listTasksInput, taskFields, taskPatch } from "@/tasks/schemas";
import {
  addProject,
  addTask,
  completeTask,
  dropTask,
  getTask,
  listProjects,
  listTasks,
  reopenTask,
  updateTask,
} from "@/tasks/service";

const INSTRUCTIONS = `Helm is Jay's task list. Use these tools to read and change his tasks.
- Tasks are never deleted: drop_task closes one that won't be done, and reopen_task brings it back.
- update_task needs the task's current version from get_task or list_tasks; if it changed meanwhile, read it again and retry.
- Dates are calendar days, YYYY-MM-DD, in Jay's time zone (America/New_York).
- Projects are named by slug (list_projects shows them).`;

function ok(data: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : { result: data },
  };
}

function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

// Expected errors (not found, version conflict, already done) and input
// errors go back to the calling session as a sentence it can act on.
// Anything else is a bug: logged here, and reported without internals.
async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (e) {
    if (isExpectedError(e)) return fail(e.message);
    if (e instanceof z.ZodError) return fail(`invalid input: ${z.prettifyError(e)}`);
    console.error("[mcp] tool failed", e);
    return fail("helm-server hit an internal error; nothing was changed");
  }
}

const id = z.string().describe("The task's id, from list_tasks or add_task");
const version = z.number().int().min(1);

// A fresh server per request: the endpoint is stateless (no MCP session), so
// any instance of the container can answer any call.
export function buildMcpServer(db: Db, actor: string): McpServer {
  const server = new McpServer({ name: "helm", version: APP_VERSION }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description:
        "List Jay's tasks. Defaults to open tasks, soonest due first. Filter by status, project slug, tag, due date or text.",
      inputSchema: listTasksInput.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) => run(async () => ({ tasks: await listTasks(db, args) })),
  );

  server.registerTool(
    "get_task",
    {
      title: "Get a task",
      description: "One task with its current version and its recent history.",
      inputSchema: { id },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => run(() => getTask(db, id)),
  );

  server.registerTool(
    "add_task",
    {
      title: "Add a task",
      description: "Add a new open task. Only the title is required.",
      inputSchema: addTaskInput.shape,
    },
    async (args) => run(() => addTask(db, args, actor)),
  );

  server.registerTool(
    "update_task",
    {
      title: "Change a task",
      description:
        "Change a task's title, notes, priority, dates, project, tags or recurrence. Pass the version you last read; set a field to null to clear it.",
      inputSchema: {
        id,
        version: version.describe("The task's version from get_task or list_tasks"),
        ...Object.fromEntries(Object.entries(taskFields).map(([k, v]) => [k, k === "title" ? v.optional() : v])),
      },
    },
    async ({ id, version, ...patch }) =>
      run(() => updateTask(db, id, version, taskPatch.parse(patch), actor)),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Mark a task done",
      description: "Mark an open task done. version is optional; pass it to refuse if the task changed since you read it.",
      inputSchema: { id, version: version.optional() },
      annotations: { idempotentHint: false },
    },
    async ({ id, version }) => run(() => completeTask(db, id, actor, version)),
  );

  server.registerTool(
    "reopen_task",
    {
      title: "Reopen a task",
      description: "Reopen a done or dropped task.",
      inputSchema: { id, version: version.optional() },
    },
    async ({ id, version }) => run(() => reopenTask(db, id, actor, version)),
  );

  server.registerTool(
    "drop_task",
    {
      title: "Drop a task",
      description:
        "Close a task that won't be done. Tasks are never deleted; a dropped task keeps its history and can be reopened.",
      inputSchema: { id, version: version.optional(), reason: z.string().trim().max(500).optional() },
    },
    async ({ id, version, reason }) => run(() => dropTask(db, id, actor, { expectedVersion: version, reason })),
  );

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description: "Projects tasks can belong to, with their slug and number of open tasks.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => ({ projects: await listProjects(db) })),
  );

  server.registerTool(
    "add_project",
    {
      title: "Add a project",
      description: "Add a project so tasks can be filed under it. The slug is how tools refer to it.",
      inputSchema: addProjectInput.shape,
    },
    async (args) => run(() => addProject(db, args)),
  );

  return server;
}
