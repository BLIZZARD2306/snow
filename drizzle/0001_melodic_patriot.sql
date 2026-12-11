CREATE TABLE `models` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`label` text NOT NULL,
	`model` text NOT NULL,
	`endpoint` text NOT NULL,
	`specialization` text NOT NULL,
	`key_cipher` text NOT NULL,
	`key_hint` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`context_limit` integer DEFAULT 32000 NOT NULL,
	`created_at` text NOT NULL
);
