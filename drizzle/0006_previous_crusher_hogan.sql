ALTER TABLE `models` ADD `updated_at` text;--> statement-breakpoint
ALTER TABLE `models` ADD `health` text DEFAULT 'unchecked' NOT NULL;--> statement-breakpoint
ALTER TABLE `models` ADD `health_detail` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `models` ADD `health_latency` integer;--> statement-breakpoint
ALTER TABLE `models` ADD `checked_at` text;