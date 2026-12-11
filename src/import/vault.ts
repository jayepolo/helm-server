import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { addTaskInput, type AddTaskInput } from "@/tasks/schemas";

// One-time import of open Obsidian Tasks lines (IMPORT-01..05). This module
// only reads: it never writes to the vault (IMPORT-05), and it never touches
// the database. scripts/import-vault.ts does the writing, through the task
// service.

export type VaultTask = {
  file: string; // vault-relative, forward slashes
  line: number; // 1-based
  raw: string;
  // Stable key for this vault line: file plus a hash of its title, so a
  // second run adds nothing (IMPORT-04) even if lines above it moved.
  sourceRef: string;
  input: AddTaskInput;
  projectName: string | null; // folder name under Projects/, for add_project
  inProgress: boolean; // "- [/]": open in Obsidian Tasks, just started
  createdInVault: string | null; // the ➕ date, kept in the import event
};

export type Unreadable = { file: string; line: number; raw: string; reason: string };

export type FileReport = {
  file: string;
  project: string | null;
  tasks: VaultTask[];
  unreadable: Unreadable[];
  done: number; // "- [x]", left behind
  otherStatus: number; // "- [-]" and other custom statuses, left behind
  olderThanSince?: number; // open, but created before --since, left behind
};

const PRIORITY: Record<string, AddTaskInput["priority"]> = {
  "🔺": "highest",
  "⏫": "high",
  "🔼": "medium",
  "🔽": "low",
  "⏬": "lowest",
};

const DATE_FIELDS = { "📅": "due_on", "⏳": "scheduled_on", "🛫": "start_on", "➕": "created", "✅": "done", "❌": "cancelled" } as const;
const SIGNIFIERS = [...Object.keys(PRIORITY), ...Object.keys(DATE_FIELDS), "🔁"];

const CHECKBOX = /^\s*[-*+] \[(.)\]\s+(.*)$/;
// Obsidian needs at least one non-digit in a tag, so "#1" stays text.
const TAG = /(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
const BLOCK_ID = /\s\^[A-Za-z0-9-]+\s*$/;

export function slugFor(folder: string): string {
  return folder
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export type ParsedLine =
  | { kind: "none" }
  | { kind: "closed"; status: string }
  | { kind: "open"; input: AddTaskInput; inProgress: boolean; createdInVault: string | null }
  | { kind: "unreadable"; reason: string };

// Parses one line in the Obsidian Tasks emoji format:
//   - [ ] Description #tag 🔁 every week 📅 2026-12-20 ⏫
export function parseLine(raw: string, project: string | null): ParsedLine {
  const m = CHECKBOX.exec(raw);
  if (!m) return { kind: "none" };
  const [, mark, body] = m;
  if (mark !== " " && mark !== "/") return { kind: "closed", status: mark };

  let text = body.replace(BLOCK_ID, "");
  const fields: Record<string, string> = {};
  let priority: AddTaskInput["priority"] = null;
  let recurrence: string | null = null;

  for (const [emoji, level] of Object.entries(PRIORITY)) {
    if (text.includes(emoji)) {
      priority ??= level;
      text = text.split(emoji).join(" ");
    }
  }
  for (const [emoji, name] of Object.entries(DATE_FIELDS)) {
    const re = new RegExp(`${emoji}\\uFE0F?\\s*(\\S+)`, "u");
    const d = re.exec(text);
    if (!d) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d[1])) return { kind: "unreadable", reason: `${emoji} is not followed by a YYYY-MM-DD date` };
    fields[name] = d[1];
    text = text.replace(d[0], " ");
  }
  const rec = new RegExp(`🔁\\uFE0F?\\s*([^${SIGNIFIERS.join("")}#]*)`, "u").exec(text);
  if (rec) {
    recurrence = rec[1].trim() || null;
    text = text.replace(rec[0], " ");
  }
  if (fields.done || fields.cancelled) return { kind: "closed", status: fields.done ? "x" : "-" };

  const tags: string[] = [];
  text = text.replace(TAG, (_all, lead: string, tag: string) => {
    tags.push(tag.toLowerCase());
    return lead;
  });
  const title = text.replace(/\s+/g, " ").trim();

  const input: AddTaskInput = {
    title,
    priority,
    due_on: fields.due_on ?? null,
    scheduled_on: fields.scheduled_on ?? null,
    start_on: fields.start_on ?? null,
    project,
    tags: [...new Set(tags)],
    recurrence,
  };
  const checked = addTaskInput.safeParse(input);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    return { kind: "unreadable", reason: `${issue.path.join(".") || "task"}: ${issue.message}` };
  }
  return { kind: "open", input, inProgress: mark === "/", createdInVault: fields.created ?? null };
}

// Every tasks.md in the vault, skipping Obsidian's own and trashed folders.
export function findTaskFiles(vault: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.toLowerCase() === "tasks.md") out.push(p);
    }
  };
  walk(vault);
  return out.sort();
}

// IMPORT-02: Projects/<Name>/... sets the project; anything else has none.
export function projectFolderFor(relFile: string): string | null {
  const parts = relFile.split("/");
  return parts[0] === "Projects" && parts.length >= 3 ? parts[1] : null;
}

export function readTaskFile(vault: string, absFile: string): FileReport {
  const file = relative(vault, absFile).split(sep).join("/");
  const folder = projectFolderFor(file);
  const project = folder ? slugFor(folder) : null;
  const report: FileReport = { file, project, tasks: [], unreadable: [], done: 0, otherStatus: 0 };
  const seen = new Map<string, number>();
  let inFence = false;

  readFileSync(absFile, "utf8")
    .split(/\r?\n/)
    .forEach((raw, i) => {
      // Tasks query blocks (```tasks) and code samples are not tasks.
      if (/^\s*(```|~~~)/.test(raw)) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;
      const parsed = parseLine(raw, project);
      if (parsed.kind === "none") return;
      if (parsed.kind === "closed") {
        if (parsed.status.toLowerCase() === "x") report.done++;
        else report.otherStatus++;
        return;
      }
      if (parsed.kind === "unreadable") {
        report.unreadable.push({ file, line: i + 1, raw: raw.trim(), reason: parsed.reason });
        return;
      }
      const hash = createHash("sha256").update(parsed.input.title.toLowerCase()).digest("hex").slice(0, 12);
      // The same title twice in one file is two tasks: number the repeats.
      const n = (seen.get(hash) ?? 0) + 1;
      seen.set(hash, n);
      report.tasks.push({
        file,
        line: i + 1,
        raw: raw.trim(),
        sourceRef: `${file}#${hash}${n > 1 ? `-${n}` : ""}`,
        input: parsed.input,
        projectName: folder,
        inProgress: parsed.inProgress,
        createdInVault: parsed.createdInVault,
      });
    });
  return report;
}

export function scanVault(vault: string): FileReport[] {
  return findTaskFiles(vault).map((f) => readTaskFile(vault, f));
}

// Keeps tasks created (➕) on or after `since`. A task with no ➕ date can't
// be aged, so it is kept. Dropped ones are counted in olderThanSince.
export function keepSince(reports: FileReport[], since: string): FileReport[] {
  return reports.map((r) => {
    const tasks = r.tasks.filter((t) => !t.createdInVault || t.createdInVault >= since);
    return { ...r, tasks, olderThanSince: r.tasks.length - tasks.length };
  });
}
