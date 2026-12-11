-- The collectors run inside the app, as helm_app: they upsert their one row
-- each. No DELETE: a collector that is removed simply stops updating its row.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'helm_app') THEN
    GRANT SELECT, INSERT, UPDATE ON collector_state TO helm_app;
  END IF;
END $$;
