CREATE TABLE `mcp_servers` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`url` text NOT NULL,
	`secret_header` text DEFAULT 'Authorization' NOT NULL,
	`secret_prefix` text DEFAULT 'Bearer ' NOT NULL,
	`secret_cipher` text,
	`secret_hint` text DEFAULT '' NOT NULL,
	`extra_headers` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`tools` text DEFAULT '[]' NOT NULL,
	`tools_synced_at` text,
	`last_error` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_name` ON `mcp_servers` (`owner`,`name`);--> statement-breakpoint
CREATE TABLE `pending_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`server_id` text NOT NULL,
	`tool` text NOT NULL,
	`args` text DEFAULT '{}' NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`requested_by` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`result` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`decided_at` text
);
--> statement-breakpoint
CREATE INDEX `pending_actions_owner` ON `pending_actions` (`owner`,`status`,`created_at`);