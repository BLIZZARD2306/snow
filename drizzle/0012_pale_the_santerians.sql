CREATE TABLE `design_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`use_when` text DEFAULT '' NOT NULL,
	`content` text NOT NULL,
	`note_id` integer,
	`synced_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `design_templates_name` ON `design_templates` (`owner`,`name`);