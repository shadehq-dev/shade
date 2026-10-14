CREATE TABLE "analytics_sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"key" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_hit_at" timestamp with time zone,
	CONSTRAINT "analytics_sites_origin_unique" UNIQUE("origin"),
	CONSTRAINT "analytics_sites_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "analytics_daily" DROP CONSTRAINT "analytics_daily_day_path_pk";--> statement-breakpoint
ALTER TABLE "analytics_referrers" DROP CONSTRAINT "analytics_referrers_day_host_pk";--> statement-breakpoint
ALTER TABLE "analytics_seen" DROP CONSTRAINT "analytics_seen_day_hash_path_pk";--> statement-breakpoint
ALTER TABLE "analytics_daily" ADD COLUMN "site" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "analytics_referrers" ADD COLUMN "site" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "analytics_seen" ADD COLUMN "site" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "analytics_daily" ADD CONSTRAINT "analytics_daily_site_day_path_pk" PRIMARY KEY("site","day","path");--> statement-breakpoint
ALTER TABLE "analytics_referrers" ADD CONSTRAINT "analytics_referrers_site_day_host_pk" PRIMARY KEY("site","day","host");--> statement-breakpoint
ALTER TABLE "analytics_seen" ADD CONSTRAINT "analytics_seen_site_day_hash_path_pk" PRIMARY KEY("site","day","hash","path");--> statement-breakpoint
ALTER TABLE "analytics_sites" ADD CONSTRAINT "analytics_sites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;