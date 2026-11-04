/*
 * Every feature's part of the manifest (decision 0004, kernel/plugins/manifest-parts.ts): each `manifest.ts` declares
 * its part on `ShadePlugin` and registers how it is checked and registered. Then the hooks features fire, each
 * declared on the kernel's `HookPayloads`. Loaded by every entry that loads plugins (`@shadestack/core/plugins`, the
 * core entry, the plugin SDK), so the loader knows every feature part before it runs and a manifest type-checks with
 * every part and hook. A feature with a new part or hook adds it here.
 */
import '../features/ai/server/mcp/manifest'
// The calendars capability (decision 0010 point 8): calendars registers the capability it gives.
import '../features/calendars/server/manifest'
import '../features/consent/server/manifest'
import '../features/data/server/manifest'
// The email capability (decision 0008): email registers the capability it gives.
import '../features/email/server/manifest'
import '../features/entries/server/manifest'
// The capabilities of files, live updates, notify and webhooks (decision 0010 points 20, 21, 24, 25).
import '../features/files/server/manifest'
import '../features/forms/server/manifest'
// The kv capability and its privacy entry (decisions 0010, 0018): kv registers the capability it gives.
import '../features/kv/server/manifest'
import '../features/live/server/manifest'
import '../features/media/server/manifest'
import '../features/notify/server/manifest'
import '../features/paths/server/manifest'
import '../features/payments/server/manifest'
import '../features/plugin-manager/server/manifest'
import '../features/publishing/server/manifest'
// Plugins' jobs and the queue capability (decision 0026).
import '../features/queue/server/manifest'
import '../features/privacy/server/manifest'
import '../features/retention/server/manifest'
// The services capability (decision 0024): the client's services a trusted plugin calls through the host.
import '../features/services/server/manifest'
// The accounts a plugin's user columns refer to, which the personal data feature part checks (decision 0011).
import '../features/users/server/account-table'
// User roles (decision 0011).
import '../features/users/server/manifest'
import '../features/webhooks/server/manifest'
import '../features/entries/server/hooks'
import '../features/media/server/hooks'
import '../features/paths/server/hooks'
import '../features/plugin-manager/server/hooks'
import '../features/errors/server/hooks'
