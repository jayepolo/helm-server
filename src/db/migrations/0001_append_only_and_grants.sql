-- TASK-06: task_events is append-only. The trigger refuses UPDATE, DELETE and
-- TRUNCATE for every role, the app's included, so history cannot be rewritten
-- even by a bug. (The migrator can still drop the trigger in a migration,
-- which is a reviewed change, not a runtime one.)
CREATE FUNCTION task_events_refuse_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'task_events is append-only (% refused)', TG_OP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER task_events_no_update_delete
  BEFORE UPDATE OR DELETE ON task_events
  FOR EACH ROW EXECUTE FUNCTION task_events_refuse_change();
--> statement-breakpoint
CREATE TRIGGER task_events_no_truncate
  BEFORE TRUNCATE ON task_events
  FOR EACH STATEMENT EXECUTE FUNCTION task_events_refuse_change();
--> statement-breakpoint
-- Runtime role: rows only, no DDL, no deletes. helm_app is created by
-- scripts/db-bootstrap.ts locally and in CI, and by the compose db-init step
-- on Tanzu. Skipped when the role does not exist so a bare database can still
-- be migrated.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_app') THEN
    GRANT USAGE ON SCHEMA public TO helm_app;
    GRANT SELECT, INSERT, UPDATE ON tasks, projects TO helm_app;
    GRANT SELECT, INSERT ON task_events TO helm_app;
    GRANT USAGE ON SEQUENCE task_events_id_seq TO helm_app;
  END IF;
END $$;
