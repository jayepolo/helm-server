import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { keepSince, scanVault, type FileReport } from "@/import/vault";
import { addProject, addTask } from "@/tasks/service";

// One-time import of the vault's open tasks into helm-server (IMPORT-01..05).
//
//   npx tsx scripts/import-vault.ts                 parse only, no database
//   IMPORT_DATABASE_URL=... npx tsx scripts/import-vault.ts
//                                                   dry run: also says what is new
//   IMPORT_DATABASE_URL=... npx tsx scripts/import-vault.ts --apply
//                                                   writes, through the task service
//   --since YYYY-MM-DD   only tasks created (➕) on or after that day; tasks
//                        with no ➕ date are still imported
//
// Reads the vault and never writes to it. Safe to run again: a task already
// imported (same source_ref) is skipped.

const ACTOR = "vault-import";
const SOURCE = "obsidian";
const IN_PROGRESS_TAG = "in-progress";

const { values: args } = parseArgs({
  options: {
    vault: { type: "string", default: join(homedir(), "Documents", "Vault") },
    apply: { type: "boolean", default: false },
    since: { type: "string" },
    verbose: { type: "boolean", short: "v", default: false },
  },
});

async function main() {
  if (args.since && !/^\d{4}-\d{2}-\d{2}$/.test(args.since)) fail("--since takes YYYY-MM-DD");
  const all = scanVault(args.vault!);
  const reports = args.since ? keepSince(all, args.since) : all;
  if (args.since) console.log(`only tasks created on or after ${args.since} (or with no ➕ date)`);
  const url = process.env.IMPORT_DATABASE_URL;
  if (args.apply && !url) fail("--apply needs IMPORT_DATABASE_URL");

  let db: Db | undefined;
  let pool: Pool | undefined;
  let existingRefs = new Set<string>();
  let existingProjects = new Set<string>();
  if (url) {
    pool = new Pool({ connectionString: url, max: 2 });
    db = drizzle(pool, { schema });
    const where = new URL(url);
    console.log(`database: ${where.hostname}:${where.port || 5432}${where.pathname} as ${where.username}`);
    existingRefs = await importedRefs(db, reports);
    existingProjects = new Set((await db.select({ slug: schema.projects.slug }).from(schema.projects)).map((p) => p.slug));
  }

  printReport(reports, url ? existingRefs : undefined, url ? existingProjects : undefined);

  if (!args.apply) {
    console.log(`\nDry run: nothing written.${url ? "" : " Set IMPORT_DATABASE_URL to see what is already imported."}`);
    await pool?.end();
    return;
  }

  const result = await apply(db!, reports, existingRefs, existingProjects);
  console.log(`\nImported ${result.added} tasks, created ${result.projects} projects, skipped ${result.skipped} already imported.`);
  await pool?.end();
}

async function importedRefs(db: Db, reports: FileReport[]) {
  const refs = reports.flatMap((r) => r.tasks.map((t) => t.sourceRef));
  if (refs.length === 0) return new Set<string>();
  const rows = await db
    .select({ ref: schema.tasks.sourceRef })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.source, SOURCE), inArray(schema.tasks.sourceRef, refs)));
  return new Set(rows.map((r) => r.ref!));
}

function printReport(reports: FileReport[], existing?: Set<string>, projects?: Set<string>) {
  const rows = reports.map((r) => {
    const already = existing ? r.tasks.filter((t) => existing.has(t.sourceRef)).length : 0;
    return {
      file: r.file,
      project: r.project ?? "(none)",
      open: r.tasks.length,
      ...(existing ? { new: r.tasks.length - already } : {}),
      ...(args.since ? { "older (left)": r.olderThanSince ?? 0 } : {}),
      "in progress": r.tasks.filter((t) => t.inProgress).length,
      "done (left)": r.done,
      "other (left)": r.otherStatus,
      unreadable: r.unreadable.length,
    };
  });
  console.table(rows);

  const sum = (k: keyof (typeof rows)[number]) => rows.reduce((n, r) => n + Number(r[k] ?? 0), 0);
  console.log(
    `Totals: ${reports.length} files, ${sum("open")} open tasks` +
      (existing ? ` (${sum("new")} new)` : "") +
      (args.since ? `, ${sum("older (left)")} older left behind` : "") +
      `, ${sum("in progress")} in progress, ${sum("done (left)")} done and ${sum("other (left)")} other left behind, ${sum("unreadable")} unreadable.`,
  );

  const needed = [...new Set(reports.filter((r) => r.tasks.length && r.project).map((r) => r.project!))];
  if (projects) {
    const missing = needed.filter((p) => !projects.has(p));
    console.log(`Projects to create (${missing.length}): ${missing.join(", ") || "none"}`);
  } else {
    console.log(`Projects used (${needed.length}): ${needed.join(", ")}`);
  }

  const bad = reports.flatMap((r) => r.unreadable);
  if (bad.length) {
    console.log("\nCould not read (left in the vault, not imported):");
    for (const u of bad) console.log(`  ${u.file}:${u.line}  ${u.reason}\n    ${u.raw}`);
  }

  if (args.verbose) {
    console.log("\nTasks:");
    for (const t of reports.flatMap((r) => r.tasks)) {
      const mark = existing?.has(t.sourceRef) ? "=" : "+";
      console.log(`  ${mark} ${t.file}:${t.line}  ${JSON.stringify(t.input)}`);
    }
  }
}

async function apply(db: Db, reports: FileReport[], existingRefs: Set<string>, existingProjects: Set<string>) {
  let added = 0;
  let skipped = 0;
  let projects = 0;
  for (const r of reports) {
    if (r.tasks.length === 0) continue;
    if (r.project && !existingProjects.has(r.project)) {
      await addProject(db, { slug: r.project, name: r.tasks[0].projectName! });
      existingProjects.add(r.project);
      projects++;
    }
    for (const t of r.tasks) {
      if (existingRefs.has(t.sourceRef)) {
        skipped++;
        continue;
      }
      const input = t.inProgress ? { ...t.input, tags: [...(t.input.tags ?? []), IN_PROGRESS_TAG] } : t.input;
      try {
        await addTask(db, input, ACTOR, {
          source: SOURCE,
          sourceRef: t.sourceRef,
          detail: { file: t.file, line: t.line, text: t.raw, created_in_vault: t.createdInVault },
        });
        added++;
      } catch (e) {
        // A concurrent or earlier run got there first (tasks_source_ref_uq).
        if ((e as { cause?: { code?: string } }).cause?.code === "23505" || (e as { code?: string }).code === "23505") {
          skipped++;
          continue;
        }
        throw new Error(`${t.file}:${t.line}: ${(e as Error).message}`, { cause: e });
      }
    }
    console.log(`  ${r.file}: done`);
  }
  return { added, skipped, projects };
}

function fail(msg: string): never {
  console.error(`import-vault: ${msg}`);
  process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
