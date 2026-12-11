CREATE TABLE `deployments` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`project_id` text NOT NULL,
	`target` text NOT NULL,
	`ref` text DEFAULT '' NOT NULL,
	`url` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`requested_by` text DEFAULT 'you' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `deployments_project` ON `deployments` (`owner`,`project_id`,`created_at`);