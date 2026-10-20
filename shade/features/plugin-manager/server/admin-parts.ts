import { installedPlugins, isUploadedPlugin } from '../../../platform/plugins/loader'
import { isPluginOn } from '../../../platform/plugins/switch'
import { asPlugin, type ServiceContext } from '../../../platform/context'
import type { AdminPartKind } from '../../errors/shared'

/*
 * The admin's parts of the plugins this process loaded (decision 0056), for what the server checks of them. The
 * admin shows them; the server only needs to know which exist.
 */

/**
 * The origins the admin may frame for the plugins that are on (`adminFrames`, decision 0059): each an
 * `http(s)://host[:port]` origin, at most 10 per plugin; a plugin whose answer fails or is not an origin adds nothing.
 */
export async function adminFrameOrigins(ctx: ServiceContext): Promise<string[]> {
  const found = new Set<string>()
  for (const plugin of installedPlugins()) {
    if (!plugin.adminFrames || !isPluginOn(plugin.name)) continue
    try {
      for (const origin of (await plugin.adminFrames(asPlugin(ctx, plugin.name))).slice(0, 10)) {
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
 * Whether an installed plugin with full access that is on has this dashboard widget, entry panel or settings section:
 * the error log takes reports of those parts only (`reportPluginPartError`). The admin shows no part of a plugin that
 * is off, so a report of one is made up. Uploaded plugins have none (decision 0040).
 */
export function pluginHasAdminPart(plugin: string, part: AdminPartKind, id: string): boolean {
  if (isUploadedPlugin(plugin) || !isPluginOn(plugin)) return false
  const admin = installedPlugins().find(candidate => candidate.name === plugin)?.admin
  const parts = part === 'widget' ? admin?.widgets : part === 'panel' ? admin?.panels : admin?.settings
  return parts?.some(candidate => candidate.id === id) ?? false
}
