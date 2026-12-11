CREATE TABLE `service_accounts` (
	`owner` text NOT NULL,
	`service` text NOT NULL,
	`key_cipher` text,
	`key_hint` text DEFAULT '' NOT NULL,
	`meta` text DEFAULT '{}' NOT NULL,
	`checked_at` text,
	`last_error` text DEFAULT '' NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner`, `service`)
);
