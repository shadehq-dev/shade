import { installedModules, isUntrustedModule } from '../../../../kernel/modules/loader.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { forModule, type ServiceContext } from '../../../../kernel/context.ts'
import type { AdminPartKind } from '../../../errors/errors/shared/index.ts'

/*
 * The admin's parts of the modules this process loaded (decision 0012), for what the server checks of them. The
 * admin shows them; the server only needs to know which exist.
 */

/**
 * The origins the admin may frame for the modules that are on (`adminFrames`, decision 0012): each an
 * `http(s)://host[:port]` origin, at most 10 per module; a module whose answer fails or is not an origin adds nothing.
 */
export async function adminFrameOrigins(ctx: ServiceContext): Promise<string[]> {
  const found = new Set<string>()
  for (const plugin of installedModules()) {
    if (!plugin.adminFrames || !isInstalledModuleOn(plugin.name)) continue
    try {
      for (const origin of (await plugin.adminFrames(forModule(ctx, plugin.name))).slice(0, 10)) {
        const url = typeof origin === 'string' ? URL.parse(origin) : null
        if (url && (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin.replace(/\/$/, '')) found.add(url.origin)
      }
    } catch {
      // A module that can't say frames nothing.
    }
  }
  return [...found].sort()
}

/**
 * Whether a trusted module that is on has this dashboard widget, entry panel, contact or organisation panel, settings section, entry action or chip:
 * the error log takes reports of those parts only (`reportModulePartError`). The admin shows no part of a module that
 * is off, so a report of one is made up. Untrusted modules have none (decision 0011).
 */
export function moduleHasAdminPart(plugin: string, part: AdminPartKind, id: string): boolean {
  if (isUntrustedModule(plugin) || !isInstalledModuleOn(plugin)) return false
  const admin = installedModules().find(candidate => candidate.name === plugin)?.admin
  const parts = { 'widget': admin?.widgets, 'panel': admin?.panels, 'contact-panel': admin?.contactPanels, 'organisation-panel': admin?.organisationPanels, 'settings': admin?.settings, 'entry-action': admin?.entryActions, 'entry-chip': admin?.entryChips }[part]
  return parts?.some(candidate => candidate.id === id) ?? false
}
