CREATE TABLE `nametags` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`project_id` text NOT NULL,
	`instance_id` text NOT NULL,
	`role` text NOT NULL,
	`category` text NOT NULL
);
