CREATE TABLE `grocery_items` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`project_id` text NOT NULL,
	`block_id` text NOT NULL,
	`instance_id` text NOT NULL,
	`position` integer NOT NULL,
	`role` text NOT NULL,
	`category` text NOT NULL,
	`item` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `grocery_items_project` ON `grocery_items` (`project_id`,`position`);--> statement-breakpoint
CREATE INDEX `grocery_items_item` ON `grocery_items` (`owner`,`item`);--> statement-breakpoint
ALTER TABLE `projects` ADD `grocery_list` text DEFAULT '' NOT NULL;