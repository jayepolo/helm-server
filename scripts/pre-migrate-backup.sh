#!/bin/sh
# Back up the database before migrating (tanzu2 docs/patterns/pre-migrate-backup.md).
# Copied from Seconded, where it has run on every staging and prod boot.
#
# Run by entrypoint.sh just before `drizzle-kit migrate`, with secrets already
# injected. When this boot is about to apply migrations, pg_dump the database
# first, so every schema change has a restore point taken minutes before it.
#
# On only where PRE_MIGRATE_BACKUP_DIR is set (prod and staging mount a host
# folder there). Unset -- CI, a local `docker run` -- it is skipped. Set, it is
# required: an unreachable database, a failed dump, or a dump with no table data
# exits non-zero, and the entrypoint refuses to migrate or start. A boot with
# nothing pending takes no backup. Keeps the newest PRE_MIGRATE_BACKUP_KEEP (10).
set -eu

if [ -z "${PRE_MIGRATE_BACKUP_DIR:-}" ]; then
  echo "[backup] PRE_MIGRATE_BACKUP_DIR not set; no pre-migration backup"
  exit 0
fi

# The ledger is read as the migrator. The dump uses
# PRE_MIGRATE_BACKUP_DATABASE_URL, a read-only role that can read every row
# (pg_read_all_data), so a backup never needs the migrator's write access.
# pg_dump and psql reject query parameters they don't know; drop them.
db_url="${MIGRATE_DATABASE_URL%%\?*}"
if [ -z "${PRE_MIGRATE_BACKUP_DATABASE_URL:-}" ]; then
  echo "[backup] FAILED: PRE_MIGRATE_BACKUP_DATABASE_URL not set; refusing to migrate"
  exit 1
fi
dump_url="${PRE_MIGRATE_BACKUP_DATABASE_URL%%\?*}"
journal="./src/db/migrations/meta/_journal.json"

# Drizzle's ledger: one row per applied migration, created_at = the journal's
# "when". A migration is pending when the journal has one newer than the newest
# row. Assigned first, so a database that can't be reached stops the boot.
has_table="$(psql "$db_url" -Atc "select to_regclass('drizzle.__drizzle_migrations') is not null")"
if [ "$has_table" != "t" ]; then
  echo "[backup] no migrations table yet (a new database); nothing to back up"
  exit 0
fi

applied_until="$(psql "$db_url" -Atc 'select coalesce(max(created_at), 0) from drizzle.__drizzle_migrations')"
pending="$(node -e '
  const [journal, until] = process.argv.slice(1)
  const entries = require(require("path").resolve(journal)).entries
  console.log(entries.filter((e) => e.when > Number(until)).map((e) => e.tag).join(" "))
' "$journal" "$applied_until")"
if [ -z "$pending" ]; then
  echo "[backup] no pending migrations; no backup needed"
  exit 0
fi

prefix="${PRE_MIGRATE_BACKUP_PREFIX:-helm-server}"
file="$PRE_MIGRATE_BACKUP_DIR/$prefix-pre-migrate-$(date -u +%Y%m%d-%H%M%S).dump"
echo "[backup] pending: $pending"
echo "[backup] dumping the database to $file"
# Readable by the host's backup group (the folder is setgid); nobody else
umask 007
# A failed dump leaves no partial file behind for rotation to count
trap 'rm -f "$file"' EXIT
pg_dump --format=custom --file="$file" "$dump_url"

tables="$(pg_restore --list "$file" | grep -c 'TABLE DATA' || true)"
if [ "$tables" -eq 0 ]; then
  echo "[backup] FAILED: $file holds no table data; refusing to migrate"
  exit 1
fi
trap - EXIT
echo "[backup] done: $(du -h "$file" | cut -f1), $tables tables"

keep="${PRE_MIGRATE_BACKUP_KEEP:-10}"
ls -1t "$PRE_MIGRATE_BACKUP_DIR"/"$prefix"-pre-migrate-*.dump 2>/dev/null | tail -n +"$((keep + 1))" | while read -r old; do
  rm -f "$old" && echo "[backup] rotated out $(basename "$old")"
done
