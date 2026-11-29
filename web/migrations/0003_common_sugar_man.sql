ALTER TABLE `auth_account` ADD `session_epoch` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `auth_session` ADD `session_epoch` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `auth_user` ADD `session_epoch` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TRIGGER `auth_account_epoch_insert_guard`
BEFORE INSERT ON `auth_account`
FOR EACH ROW
WHEN NEW.`session_epoch` != COALESCE((SELECT `session_epoch` FROM `auth_user` WHERE `id` = NEW.`user_id`), -1)
BEGIN
	SELECT RAISE(ABORT, 'auth_account_epoch_mismatch');
END;--> statement-breakpoint
CREATE TRIGGER `auth_account_epoch_update_guard`
BEFORE UPDATE ON `auth_account`
FOR EACH ROW
WHEN NEW.`session_epoch` != COALESCE((SELECT `session_epoch` FROM `auth_user` WHERE `id` = NEW.`user_id`), -1)
BEGIN
	SELECT RAISE(ABORT, 'auth_account_epoch_mismatch');
END;--> statement-breakpoint
CREATE TRIGGER `auth_session_epoch_insert_guard`
BEFORE INSERT ON `auth_session`
FOR EACH ROW
WHEN NEW.`session_epoch` != COALESCE((SELECT `session_epoch` FROM `auth_user` WHERE `id` = NEW.`user_id`), -1)
BEGIN
	SELECT RAISE(ABORT, 'auth_session_epoch_mismatch');
END;--> statement-breakpoint
CREATE TRIGGER `auth_session_epoch_update_guard`
BEFORE UPDATE ON `auth_session`
FOR EACH ROW
WHEN NEW.`session_epoch` != COALESCE((SELECT `session_epoch` FROM `auth_user` WHERE `id` = NEW.`user_id`), -1)
BEGIN
	SELECT RAISE(ABORT, 'auth_session_epoch_mismatch');
END;--> statement-breakpoint
CREATE TRIGGER `auth_user_epoch_monotonic_guard`
BEFORE UPDATE OF `session_epoch` ON `auth_user`
FOR EACH ROW
WHEN NEW.`session_epoch` < OLD.`session_epoch`
BEGIN
	SELECT RAISE(ABORT, 'auth_user_epoch_cannot_decrease');
END;
