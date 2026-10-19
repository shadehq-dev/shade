import { installedPlugins, isUploadedPlugin } from '../../../platform/plugins/loader'
import { isPluginOn } from '../../../platform/plugins/switch'
import type { AdminPartKind } from '../../errors/shared'

/*
 * The admin's parts of the plugins this process loaded (decision 0056), for what the server checks of them. The
 * admin shows them; the server only needs to know which exist.
 */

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
