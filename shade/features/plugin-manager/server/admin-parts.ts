import { installedPlugins, isUntrustedPlugin } from '../../../kernel/plugins/loader.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { forPlugin, type ServiceContext } from '../../../kernel/context.ts'
import type { AdminPartKind } from '../../errors/shared/index.ts'

/*
 * The admin's parts of the plugins this process loaded (decision 0009), for what the server checks of them. The
 * admin shows them; the server only needs to know which exist.
 */

/**
 * The origins the admin may frame for the plugins that are on (`adminFrames`, decision 0013): each an
 * `http(s)://host[:port]` origin, at most 10 per plugin; a plugin whose answer fails or is not an origin adds nothing.
 */
export async function adminFrameOrigins(ctx: ServiceContext): Promise<string[]> {
  const found = new Set<string>()
  for (const plugin of installedPlugins()) {
    if (!plugin.adminFrames || !isPluginOn(plugin.name)) continue
    try {
      for (const origin of (await plugin.adminFrames(forPlugin(ctx, plugin.name))).slice(0, 10)) {
        const url = typeof origin === 'string' ? URL.parse(origin) : null
        if (url && (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin.replace(/\/$/, '')) found.add(url.origin)
      }
    } catch {
      // A plugin that can't say frames nothing.
    }
  }
  return [...found].sort()
}

/**
 * Whether a trusted plugin that is on has this dashboard widget, entry panel, contact or organisation panel, settings section, entry action or chip:
 * the error log takes reports of those parts only (`reportPluginPartError`). The admin shows no part of a plugin that
 * is off, so a report of one is made up. Untrusted plugins have none (decision 0007).
 */
export function pluginHasAdminPart(plugin: string, part: AdminPartKind, id: string): boolean {
  if (isUntrustedPlugin(plugin) || !isPluginOn(plugin)) return false
  const admin = installedPlugins().find(candidate => candidate.name === plugin)?.admin
  const parts = { 'widget': admin?.widgets, 'panel': admin?.panels, 'contact-panel': admin?.contactPanels, 'organisation-panel': admin?.organisationPanels, 'settings': admin?.settings, 'entry-action': admin?.entryActions, 'entry-chip': admin?.entryChips }[part]
  return parts?.some(candidate => candidate.id === id) ?? false
}
