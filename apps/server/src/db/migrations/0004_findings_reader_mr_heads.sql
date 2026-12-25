ALTER TABLE `mr_commits` ADD `past_heads` text;--> statement-breakpoint
ALTER TABLE `mr_commits` ADD `stale_parent` text;--> statement-breakpoint
ALTER TABLE `reader_docs` ADD `file_kind` text;--> statement-breakpoint
ALTER TABLE `reader_docs` ADD `file_name` text;--> statement-breakpoint
ALTER TABLE `reader_docs` ADD `file_size` integer;--> statement-breakpoint
ALTER TABLE `test_findings` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `test_findings` ADD `images` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `test_findings` ADD `figma` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `test_findings` ADD `parent_id` text;--> statement-breakpoint
ALTER TABLE `test_findings` ADD `origin_session` text;--> statement-breakpoint
ALTER TABLE `test_findings` ADD `close_note` text DEFAULT '' NOT NULL;