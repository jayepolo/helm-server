-- Runs once on Tanzu, on first boot of an empty database volume, from the
-- compose db-init step. The twin of scripts/db-bootstrap.ts.
--
-- Invoke with psql variables (plain docker-entrypoint-initdb.d does not
-- substitute them):
--   psql -v migrator_password="$HELM_MIGRATOR_PASSWORD" \
--        -v app_password="$HELM_APP_PASSWORD" \
--        -v backup_password="$HELM_BACKUP_PASSWORD" -f db-bootstrap-container.sql
--
-- :'var' is not substituted inside DO $$ blocks, so roles are created with
-- top-level format() + \gexec (the quirk that bit Seconded's staging).
SELECT format('CREATE ROLE helm_migrator WITH LOGIN PASSWORD %L', :'migrator_password')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_migrator')
\gexec

SELECT format('CREATE ROLE helm_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'app_password')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_app')
\gexec

DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO helm_migrator', current_database());
END $$;

ALTER SCHEMA public OWNER TO helm_migrator;

-- Read-only role for scripts/pre-migrate-backup.sh (PRE_MIGRATE_BACKUP_DATABASE_URL).
SELECT format('CREATE ROLE helm_backup WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'backup_password')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_backup')
\gexec

GRANT pg_read_all_data TO helm_backup;
