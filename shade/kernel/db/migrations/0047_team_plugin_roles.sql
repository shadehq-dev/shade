-- Plugin roles: a custom role a plugin declares in its manifest (`permissions.roles`) names its plugin, the actions it
-- always holds, the roles whose members a holder may manage and the default actions last declared. Admins' own roles
-- get none of them. A team member whose plugin role went with its plugin is marked `needs_role` until an admin gives
-- them a role (plugin roles design, 13 November 2026).
ALTER TABLE "custom_roles" ADD COLUMN "plugin" text;--> statement-breakpoint
ALTER TABLE "custom_roles" ADD COLUMN "required" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "custom_roles" ADD COLUMN "manages" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "custom_roles" ADD COLUMN "declared" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "needs_role" boolean DEFAULT false NOT NULL;