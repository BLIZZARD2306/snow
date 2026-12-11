CREATE TABLE `scheduler_settings` (
	`owner` text PRIMARY KEY NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`from_address` text DEFAULT 'SNOW <onboarding@resend.dev>' NOT NULL,
	`key_cipher` text,
	`key_hint` text DEFAULT '' NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`send_hour` integer DEFAULT 8 NOT NULL,
	`auto` integer DEFAULT 1 NOT NULL,
	`last_sent_on` text DEFAULT '' NOT NULL,
	`last_status` text DEFAULT '' NOT NULL,
	`last_report` text DEFAULT '' NOT NULL,
	`updated_at` text
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`due_date` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text NOT NULL,
	`done_at` text
);
--> statement-breakpoint
CREATE INDEX `tasks_due` ON `tasks` (`owner`,`status`,`due_date`);