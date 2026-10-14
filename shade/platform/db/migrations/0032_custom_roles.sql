CREATE TABLE "custom_roles" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "custom_role" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_custom_role_custom_roles_key_fk" FOREIGN KEY ("custom_role") REFERENCES "public"."custom_roles"("key") ON DELETE restrict ON UPDATE cascade;