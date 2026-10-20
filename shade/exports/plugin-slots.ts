/*
 * Every feature's plugin slot (decision 0004, platform/plugins/slots.ts): each file declares its part of the
 * manifest on `ShadePlugin` and registers how it is checked and registered. Then the hooks features fire, each
 * declared on the kernel's `HookPayloads`. Loaded by every entry that loads plugins (`@shadestack/core/plugins`, the
 * core entry, the plugin SDK), so the loader knows every slot before it runs and a manifest type-checks with every
 * part and hook. A feature with a new part or hook adds it here.
 */
import '../blocks/plugin-slot'
import '../features/ai/server/mcp/plugin-slot'
import '../features/consent/server/plugin-slot'
import '../features/data/server/plugin-slot'
import '../features/entries/server/plugin-slot'
import '../features/forms/server/plugin-slot'
import '../features/media/server/plugin-slot'
import '../features/paths/server/plugin-slot'
import '../features/payments/server/plugin-slot'
import '../features/plugin-manager/server/plugin-slot'
import '../features/publishing/server/plugin-slot'
import '../features/privacy/server/plugin-slot'
import '../features/retention/server/plugin-slot'
// The accounts a plugin's visitor columns refer to, which the personal data slot checks (decision 0011).
import '../features/visitors/server/account-table'
// Visitor groups (decision 0011).
import '../features/visitors/server/plugin-slot'
import '../features/entries/server/hooks'
import '../features/media/server/hooks'
import '../features/paths/server/hooks'
import '../features/plugin-manager/server/hooks'
import '../features/errors/server/hooks'
