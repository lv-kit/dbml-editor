DROP INDEX `user_email_unique`;--> statement-breakpoint
DROP INDEX `user_auth_user_id_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_active_unique` ON `user` (lower(trim("email"))) WHERE "user"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `user_auth_user_id_active_unique` ON `user` (`auth_user_id`) WHERE "user"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `user_organization_id_index` ON `user` (`organization_id`);--> statement-breakpoint
CREATE INDEX `project_user_id_index` ON `project` (`user_id`);