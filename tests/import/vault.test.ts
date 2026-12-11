import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { keepSince, parseLine, projectFolderFor, scanVault, slugFor } from "@/import/vault";
import { addTask, getTask } from "@/tasks/service";
import { ACTOR, closeDb, db, resetDb } from "../helpers";

describe("parseLine", () => {
  it("reads text, tags, dates, priority and recurrence", () => {
    const p = parseLine("- [ ] Renew passport #errands #Travel 🔁 every year ⏳ 2026-12-01 📅 2026-12-20 ⏫ ➕ 2026-11-01 ^abc123", "apponaug");
    expect(p).toEqual({
      kind: "open",
      inProgress: false,
      createdInVault: "2026-11-01",
      input: {
        title: "Renew passport",
        priority: "high",
        due_on: "2026-12-20",
        scheduled_on: "2026-12-01",
        start_on: null,
        project: "apponaug",
        tags: ["errands", "travel"],
        recurrence: "every year",
      },
    });
  });

  it("keeps numbers and links as text", () => {
    const p = parseLine("- [/] merge tanzu2 PR #44, see [[notes]] #tanzu2 🔺", null);
    expect(p).toMatchObject({ kind: "open", inProgress: true, input: { title: "merge tanzu2 PR #44, see [[notes]]", priority: "highest", tags: ["tanzu2"] } });
  });

  it("leaves done, cancelled and non-task lines alone", () => {
    expect(parseLine("- [x] done #a", null)).toEqual({ kind: "closed", status: "x" });
    expect(parseLine("- [-] cancelled", null)).toEqual({ kind: "closed", status: "-" });
    expect(parseLine("- [ ] odd ✅ 2026-01-01", null)).toEqual({ kind: "closed", status: "x" });
    expect(parseLine("- plain bullet", null)).toEqual({ kind: "none" });
  });

  it("reports what it can't read", () => {
    expect(parseLine("- [ ] x 📅 soon", null)).toMatchObject({ kind: "unreadable" });
    expect(parseLine("- [ ] x 📅 2026-02-30", null)).toMatchObject({ kind: "unreadable", reason: /calendar day/ });
    expect(parseLine("- [ ] #only-a-tag", null)).toMatchObject({ kind: "unreadable" });
  });
});

describe("files and projects", () => {
  it("takes the project from Projects/<Name>/ only", () => {
    expect(projectFolderFor("Projects/LLChub/tasks.md")).toBe("LLChub");
    expect(projectFolderFor("Projects/Helm/sub/tasks.md")).toBe("Helm");
    expect(projectFolderFor("Me/tasks.md")).toBeNull();
    expect(slugFor("Spice Route")).toBe("spice-route");
  });

  it("scans tasks.md files, skips query blocks and numbers repeated titles", () => {
    const vault = mkdtempSync(join(tmpdir(), "vault-"));
    mkdirSync(join(vault, "Projects", "Helm"), { recursive: true });
    mkdirSync(join(vault, "Me"));
    mkdirSync(join(vault, ".trash", "Old"), { recursive: true });
    const helm = "- [ ] Same #helm\n- [ ] Same #helm\n```tasks\n- [ ] not a task\n```\n- [x] old\n";
    writeFileSync(join(vault, "Projects", "Helm", "tasks.md"), helm);
    writeFileSync(join(vault, "Me", "tasks.md"), "- [ ] Personal 📅 2026-12-24\n");
    writeFileSync(join(vault, ".trash", "Old", "tasks.md"), "- [ ] trashed\n");

    const [me, h] = scanVault(vault);
    expect(me).toMatchObject({ file: "Me/tasks.md", project: null, tasks: [{ line: 1, input: { title: "Personal" } }] });
    expect(h.project).toBe("helm");
    expect(h.done).toBe(1);
    expect(h.tasks.map((t) => t.line)).toEqual([1, 2]);
    expect(h.tasks[1].sourceRef).toBe(`${h.tasks[0].sourceRef}-2`);
    // IMPORT-05: the vault is read, never written.
    expect(readFileSync(join(vault, "Projects", "Helm", "tasks.md"), "utf8")).toBe(helm);
  });
});

describe("keepSince", () => {
  it("keeps recent and undated tasks, counts the rest", () => {
    const vault = mkdtempSync(join(tmpdir(), "vault-"));
    mkdirSync(join(vault, "Me"));
    writeFileSync(join(vault, "Me", "tasks.md"), "- [ ] old ➕ 2026-01-01\n- [ ] new ➕ 2026-10-01\n- [ ] undated\n");
    const [me] = keepSince(scanVault(vault), "2026-09-12");
    expect(me.tasks.map((t) => t.input.title)).toEqual(["new", "undated"]);
    expect(me.olderThanSince).toBe(1);
  });
});

describe("addTask with an import origin", () => {
  beforeEach(resetDb);
  afterAll(closeDb);

  it("records where the task came from and refuses the same source_ref twice", async () => {
    const origin = { source: "obsidian", sourceRef: "Me/tasks.md#abc", detail: { file: "Me/tasks.md", line: 3 } };
    const t = await addTask(db(), { title: "Imported" }, ACTOR, origin);
    const full = await getTask(db(), t.id);
    expect(t.source).toBe("obsidian");
    expect(full.history[0].changes).toMatchObject({ origin: { source: "obsidian", ref: "Me/tasks.md#abc", file: "Me/tasks.md", line: 3 } });
    await expect(addTask(db(), { title: "Imported" }, ACTOR, origin)).rejects.toThrow();
  });
});
