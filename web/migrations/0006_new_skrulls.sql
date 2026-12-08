DROP INDEX `organization_slug_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `organization_slug_active_unique` ON `organization` (`slug`) WHERE "organization"."deleted_at" IS NULL;