CREATE TABLE "collector_state" (
	"name" text PRIMARY KEY NOT NULL,
	"data" jsonb,
	"ok_at" timestamp with time zone,
	"error" text,
	"error_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
