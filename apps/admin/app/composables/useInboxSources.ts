import type { AdminInboxSource } from '~/utils/admin-nav'
import type { InboxSource } from '~/utils/build-admin-nav'

/**
 * Every source of the Inbox (decision 0012 point 12): core features' (`admin/inbox.ts`, gathered in
 * `#build/shade-feature-inbox.mjs` by modules/shade-features.ts) and those of the plugins that are on (`admin.inbox`),
 * with the API addresses of their counts and items. Who may see which is the navigation's (buildAdminNav, by
 * `requires`).
 */
export function useInboxSources(core: readonly AdminInboxSource[]) {
  const { inbox: pluginSources } = usePluginContributions()
  const { enabled } = usePluginSwitch()
  return computed<InboxSource[]>(() => [
    ...core.map(source => ({
      key: `core:${source.id}`,
      plugin: null,
      label: source.label,
      icon: source.icon,
      ...(source.requires ? { requires: source.requires } : {}),
      count: source.count,
      items: source.items,
      to: source.to,
      ...(source.feature ? { feature: source.feature } : {})
    })),
    ...pluginSources.value
      .filter(source => enabled.value?.includes(source.plugin))
      .map(source => ({
        key: `${source.plugin}:${source.id}`,
        plugin: source.plugin,
        label: source.label,
        icon: source.icon,
        requires: source.requires,
        count: `/api/plugins/${source.plugin}${source.count}`,
        items: `/api/plugins/${source.plugin}${source.items}`,
        to: source.to
      }))
  ])
}
