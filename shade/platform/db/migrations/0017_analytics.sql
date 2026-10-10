CREATE TABLE "analytics_daily" (
	"day" date NOT NULL,
	"path" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"visitors" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_daily_day_path_pk" PRIMARY KEY("day","path")
);
--> statement-breakpoint
CREATE TABLE "analytics_referrers" (
	"day" date NOT NULL,
	"host" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_referrers_day_host_pk" PRIMARY KEY("day","host")
);
--> statement-breakpoint
CREATE TABLE "analytics_seen" (
	"day" date NOT NULL,
	"hash" text NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "analytics_seen_day_hash_path_pk" PRIMARY KEY("day","hash","path")
);
--> statement-breakpoint
CREATE INDEX "analytics_referrers_day_idx" ON "analytics_referrers" USING btree ("day");