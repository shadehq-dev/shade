-- The plugin that acted as itself on an audit entry (decision 0055, platform plan step 3): told apart by the actor's
-- role, never by its name, which anyone may choose. A new nullable column; nothing stored changes.
ALTER TABLE "audit_log" ADD COLUMN "actor_plugin" text;
