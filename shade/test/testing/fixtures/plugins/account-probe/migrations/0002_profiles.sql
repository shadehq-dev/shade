CREATE TABLE "account_probe_profiles" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_probe_profiles" ADD CONSTRAINT "account_probe_profiles_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;