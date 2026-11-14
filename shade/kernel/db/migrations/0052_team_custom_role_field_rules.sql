-- Field rules of custom roles (decision 0006 point 16): per collection, the top-level fields a role may only read or may
-- not see. Every role starts with none, so nothing changes until an admin sets one.
ALTER TABLE "custom_roles" ADD COLUMN "field_rules" jsonb DEFAULT '{}'::jsonb NOT NULL;
