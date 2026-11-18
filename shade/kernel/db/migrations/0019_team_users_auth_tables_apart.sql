-- Better Auth's tables apart from SHADE's (decision 0006, batch AU1, 18 November 2026): its own copy of each team member
-- and user it signs in (`auth_users`, `user_logins`, by the member's or account's id) takes the columns only it needs
-- (`email_verified`, `image`, `two_factor_enabled`) off `team_members` and `users`; SHADE's own team links (password,
-- email change, a session's leave to add a passkey) move out of Better Auth's `auth_verifications` into `team_links`.
CREATE TYPE "public"."team_link_kind" AS ENUM('password', 'email', 'passkey');--> statement-breakpoint
CREATE TABLE "auth_users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "team_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "team_link_kind" NOT NULL,
	"key" text NOT NULL,
	"member_id" uuid NOT NULL,
	"new_email" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_links_kind_key_key" UNIQUE("kind","key")
);
--> statement-breakpoint
CREATE TABLE "user_logins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_logins_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "auth_users" ADD CONSTRAINT "auth_users_id_team_members_id_fk" FOREIGN KEY ("id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_links" ADD CONSTRAINT "team_links_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_logins" ADD CONSTRAINT "user_logins_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_links_member_id_idx" ON "team_links" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_links_expires_at_idx" ON "team_links" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "team_members" DROP COLUMN "email_verified";--> statement-breakpoint
ALTER TABLE "team_members" DROP COLUMN "image";--> statement-breakpoint
ALTER TABLE "team_members" DROP COLUMN "two_factor_enabled";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "email_verified";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "image";