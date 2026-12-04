import { inboxSourcesOf } from '~/utils/inbox'
import type { AdminInboxSource } from '~/utils/admin-nav'
import type { InboxSource } from '~/utils/build-admin-nav'

/**
 * Every source of the Inbox (decision 0012 point 12): core features' (`admin/inbox.ts`, gathered in
 * `#build/shade-feature-inbox.mjs` by modules/shade-modules.ts) and those of the modules that are on (`admin.inbox`),
 * with the API addresses of their counts and items (inboxSourcesOf). Who may see which is the navigation's
 * (buildAdminNav, by `requires`).
 */
export function useInboxSources(core: readonly AdminInboxSource[]) {
  const { inbox: moduleSources } = useModuleContributions()
  const { enabled } = useInstalledModuleSwitch()
  return computed<InboxSource[]>(() => inboxSourcesOf(core, moduleSources.value, enabled.value))
}
