-- The capability `events` is renamed `subscribe` (decision 0051; Dimitri, 16 November 2026: `emits` declares a plugin's
-- events, `on` hears them, `subscribe` is the permission to hear) where SHADE reads it back: plugins' capability states.
-- Untrusted plugins never have it (it needs a trusted plugin), so their stored manifests hold none; a signed server
-- package's `capabilities.events` is read as `subscribe` when it is loaded (`CAPABILITY_ALIASES`). Past audit rows keep
-- what they say.
UPDATE "plugin_capabilities" SET "capability" = 'subscribe' WHERE "capability" = 'events';
