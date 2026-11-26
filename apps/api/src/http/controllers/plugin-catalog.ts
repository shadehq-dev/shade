import {
  deletePluginBackup,
  exportPluginData,
  getPluginBackup,
  getPluginImpact,
  getSwitches,
  listPluginBackups,
  listPlugins,
  setPluginEnabled,
  turnOffPlugin,
  uninstallPlugin,
  updatePluginSettings
} from '@shadestack/core/services'
import { downloadJson } from '../download.ts'
import { SetPluginEnabledInput, TurnOffPluginInput, UninstallPluginInput, UpdatePluginSettingsInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

const stamp = () => new Date().toISOString().slice(0, 10)

/*
 * The Plugins page (routes/api.ts: /api/plugins/catalog; decision 0011). `catalog` is a reserved plugin name, so this
 * never meets `/api/plugins/<name>/*`, where the plugins' own routes live (controllers/plugins.ts).
 */
export const index = async (c: Ctx) => c.json(await listPlugins(c.var.ctx, c.var.runtime.pluginTrust()))
/** Names of the plugins that are on: the admin hides what belongs to the others. Any signed-in user. */
/** The installed plugins and the ones that are on, for the admin's switch. */
export const switches = async (c: Ctx) => c.json(await getSwitches(c.var.ctx))
export const backups = async (c: Ctx) => c.json(await listPluginBackups(c.var.ctx))
export const backup = async (c: Ctx) =>
  downloadJson(c, `plugin-backup-${param(c, 'id')}.json`, await getPluginBackup(c.var.ctx, param(c, 'id')))

export async function destroyBackup(c: Ctx) {
  await deletePluginBackup(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/** Switching, and turning off, start or stop an untrusted plugin's sandbox at once (routes/api.ts: `reloadsSandbox`). */
export const setEnabled = async (c: Ctx) => c.json(await setPluginEnabled(c.var.ctx, param(c, 'name'), await body(c, SetPluginEnabledInput)))
export const updateSettings = async (c: Ctx) =>
  c.json(await updatePluginSettings(c.var.ctx, param(c, 'name'), await body(c, UpdatePluginSettingsInput)))
/** The impact report shown before turning a plugin off. */
export const impact = async (c: Ctx) => c.json(await getPluginImpact(c.var.ctx, param(c, 'name')))
export const turnOff = async (c: Ctx) => c.json(await turnOffPlugin(c.var.ctx, param(c, 'name'), await body(c, TurnOffPluginInput)))

export async function exportData(c: Ctx) {
  const name = param(c, 'name')
  return downloadJson(c, `${name}-${stamp()}.json`, (await exportPluginData(c.var.ctx, name)).data)
}

export const uninstall = async (c: Ctx) => c.json(await uninstallPlugin(c.var.ctx, param(c, 'name'), await body(c, UninstallPluginInput)))
