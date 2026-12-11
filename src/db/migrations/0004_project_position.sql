ALTER TABLE "projects" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Start every existing project in a fixed order (by slug), so the dashboard
-- stops re-sorting them; Jay rearranges from there by dragging.
UPDATE "projects" p SET "position" = o.n
FROM (SELECT "id", row_number() OVER (ORDER BY "slug") - 1 AS n FROM "projects") o
WHERE p."id" = o."id";
