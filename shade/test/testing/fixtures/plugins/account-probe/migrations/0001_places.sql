CREATE TABLE "account_probe_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "account_probe_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"place_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_probe_tasks" ADD CONSTRAINT "account_probe_tasks_place_id_account_probe_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."account_probe_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_probe_tasks_place_id_idx" ON "account_probe_tasks" USING btree ("place_id");