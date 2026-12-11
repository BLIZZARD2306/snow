CREATE TABLE `agent_access` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`project_id` text NOT NULL,
	`instance_id` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_access_token_hash_unique` ON `agent_access` (`token_hash`);--> statement-breakpoint
ALTER TABLE `reports` ADD `instance_id` text DEFAULT '' NOT NULL;