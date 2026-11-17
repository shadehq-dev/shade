CREATE TABLE "user_probe_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_probe_profiles" ADD CONSTRAINT "user_probe_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;