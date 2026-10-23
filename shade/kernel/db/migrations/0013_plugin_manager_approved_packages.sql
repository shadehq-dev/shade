-- The approval flow (decision 0007 point 6; plugin platform design §2.3, §7.1 item 11): a server package an admin
-- approved is installed without a signature, so `signed_by` may be empty, and the row names the approval it was
-- installed with. Its trust is still worked out at every start from `plugin_approvals` (`trustOf`). Only loosens a
-- constraint and adds a column; every row so far is signed.
ALTER TABLE "plugin_packages" ALTER COLUMN "signed_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "plugin_packages" ADD COLUMN "approval_id" uuid;--> statement-breakpoint
ALTER TABLE "plugin_packages" ADD CONSTRAINT "plugin_packages_approval_id_plugin_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."plugin_approvals"("id") ON DELETE set null ON UPDATE no action;