import { inboxSourcesOf } from '~/utils/inbox'
import type { DashInboxSource } from '~/utils/dash-nav'
import type { InboxSource } from '~/utils/build-dash-nav'

/**
 * Every source of the Inbox (decision 0012 point 12): core features' (`dash/inbox.ts`, gathered in
 * `#build/shade-feature-inbox.mjs` by modules/shade-modules.ts) and those of the modules that are on (`admin.inbox`),
 * with the API addresses of their counts and items (inboxSourcesOf). Who may see which is the navigation's
 * (buildDashNav, by `requires`).
 */
export function useInboxSources(core: readonly DashInboxSource[]) {
  const { inbox: moduleSources } = useModuleContributions()
  const { enabled } = useInstalledModuleSwitch()
  return computed<InboxSource[]>(() => inboxSourcesOf(core, moduleSources.value, enabled.value))
}
