-- The trash for entries and media (decision 0005 point 14): deleting moves an item to the trash, from which it is restored or
-- deleted forever; retention empties it after its period. Entries keep theirs in one table, media in two columns.
CREATE TABLE "entry_trash" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"title" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_by" uuid,
	CONSTRAINT "entry_trash_collection_entry_id_pk" PRIMARY KEY("collection","entry_id")
);
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "entry_trash" ADD CONSTRAINT "entry_trash_deleted_by_team_members_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_trash_deleted_at_idx" ON "entry_trash" USING btree ("deleted_at");--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_deleted_by_team_members_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_deleted_at_idx" ON "media" USING btree ("deleted_at");