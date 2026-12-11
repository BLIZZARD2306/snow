CREATE TABLE `lessons` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`role` text NOT NULL,
	`lesson` text NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`project_id` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lessons_role` ON `lessons` (`owner`,`role`,`created_at`);