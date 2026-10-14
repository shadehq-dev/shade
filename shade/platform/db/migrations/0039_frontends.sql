CREATE TABLE "frontends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"deploy_webhook_url" text,
	"last_deploy_at" timestamp with time zone,
	"last_deploy_ok" boolean,
	"last_deploy_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontends_origin_unique" UNIQUE("origin")
);
