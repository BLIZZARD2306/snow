CREATE TABLE `tools` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`url` text NOT NULL,
	`method` text DEFAULT 'POST' NOT NULL,
	`params` text DEFAULT '[]' NOT NULL,
	`secret_header` text DEFAULT '' NOT NULL,
	`secret_cipher` text,
	`secret_hint` text DEFAULT '' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text
);
--> statement-breakpoint
ALTER TABLE `roles` ADD `tools` text DEFAULT '[]' NOT NULL;