import type { NavigationMenuItem } from '@nuxt/ui'

/**
 * The main sidebar's groups, tidied (dashboard polish, 2026-11-14):
 * - one group per name: a plugin whose group has a collection group's name (a shop's orders, beside its products and
 *   categories) puts its pages in that group, after the collections, instead of a second group of the same name;
 * - a collection group of one entry is that entry (its name once, not twice over). `onSelect` is what choosing it does (the
 *   phone's menu closes). The plugins' groups stay groups, whatever their size: they head the More view.
 */
export function arrangeSidebarGroups(collections: NavigationMenuItem[], plugins: NavigationMenuItem[], onSelect?: () => void) {
  const joined = new Set<NavigationMenuItem>()
  const merged = collections.map((group) => {
    const same = plugins.filter(plugin => plugin.label === group.label)
    for (const plugin of same) joined.add(plugin)
    return same.length ? { ...group, children: [...(group.children ?? []), ...same.flatMap(plugin => plugin.children ?? [])] } : group
  })
  const single = (items: NavigationMenuItem[]) => items.map(item => (item.children?.length === 1 ? { ...item.children[0]!, ...(onSelect ? { onSelect } : {}) } : item))
  return { content: single(merged), plugins: plugins.filter(plugin => !joined.has(plugin)) }
}

/**
 * Where a rail popover of `height` opens beside its icon, in the sidebar between `edge.top` and `edge.bottom`: from the
 * icon's top if it fits, else upwards from the icon's bottom if its top then stays inside the sidebar, else from the top
 * and shifted into view.
 */
export function railAlign(icon: { top: number, bottom: number }, height: number, edge: { top: number, bottom: number }): 'start' | 'end' | 'shift' {
  if (icon.top + height <= edge.bottom) return 'start'
  return icon.bottom - height >= edge.top ? 'end' : 'shift'
}

/**
 * The values of the groups holding the screen at `path`, outermost first (a section, then a collection group inside
 * it): the sidebar opens in the last one, and each row on the way carries the current pill. Empty for a screen at the
 * top level.
 */
export function currentChain(items: readonly NavigationMenuItem[], path: string): string[] {
  for (const item of items) {
    if (!item.value || !item.children?.length) continue
    // A heading over links (a plugin's group in More) is no level of its own: its links count as the view's.
    const children = item.children.flatMap((child: NavigationMenuItem): readonly NavigationMenuItem[] => {
      const inside = child.children ?? []
      return inside.length && !child.value ? inside : [child]
    })
    const inner = currentChain(children, path)
    if (inner.length) return [String(item.value), ...inner]
    if (children.some(child => child.to && (path === String(child.to) || path.startsWith(`${String(child.to)}/`)))) return [String(item.value)]
  }
  return []
}
