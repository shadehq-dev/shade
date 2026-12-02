-- The address index keeps each address's summary and whether it is public now, so the site's address list is one query (2 December 2026).
ALTER TABLE "public_paths" ADD COLUMN "live" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "public_paths" ADD COLUMN "collection" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_paths" ADD COLUMN "slug" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_paths" ADD COLUMN "title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_paths" ADD COLUMN "noindex" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "public_paths" ADD COLUMN "entry_published_at" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_paths" ADD COLUMN "entry_updated_at" text DEFAULT '' NOT NULL;