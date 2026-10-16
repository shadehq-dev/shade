import {
  deletePluginBackup,
  exportPluginData,
  getPluginBackup,
  getPluginImpact,
  getSwitches,
  listEnabledPlugins,
  listPluginBackups,
  listPlugins,
  setPluginEnabled,
  turnOffPlugin,
  uninstallPlugin,
  updatePluginSettings
} from '@shadecms/shade/core'
import { SetPluginEnabledInput, TurnOffPluginInput, UninstallPluginInput, UpdatePluginSettingsInput } from '@shadecms/shade/schema'
import type { Ctx } from '../env'
import { body, param } from '../input'

/** A JSON file to save, never cached (it may hold personal data). */
function download(c: Ctx, filename: string, data: unknown): Response {
  c.header('Content-Disposition', `attachment; filename="${filename}"`)
  c.header('Cache-Control', 'no-store')
  return c.json(data)
}

const stamp = () => new Date().toISOString().slice(0, 10)

/*
 * The Plugins page (routes/api.ts: /api/plugins/catalog; decision 0011). `catalog` is a reserved plugin name, so this
 * never meets `/api/plugins/<name>/*`, where the plugins' own routes live (controllers/plugins.ts).
 */
export const index = async (c: Ctx) => c.json(await listPlugins(c.var.ctx))
/** Names of the plugins that are on: the admin hides what belongs to the others. Any signed-in user. */
export const enabled = async (c: Ctx) => c.json(await listEnabledPlugins(c.var.ctx))
/** The plugins that are on and whether there is an own website (decision 0042), for the admin's switch. */
export const switches = async (c: Ctx) => c.json(await getSwitches(c.var.ctx))
export const backups = async (c: Ctx) => c.json(await listPluginBackups(c.var.ctx))
export const backup = async (c: Ctx) =>
  download(c, `plugin-backup-${param(c, 'id')}.json`, await getPluginBackup(c.var.ctx, param(c, 'id')))

export async function destroyBackup(c: Ctx) {
  await deletePluginBackup(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/** Switching also starts or stops an uploaded plugin's sandbox at once (decision 0034). */
export async function setEnabled(c: Ctx) {
  const input = await body(c, SetPluginEnabledInput)
  const at = Date.now()
  const info = await setPluginEnabled(c.var.ctx, param(c, 'name'), input)
  await c.var.runtime.reloadUploadedPlugins({ action: `switching ${param(c, 'name')} ${input.enabled ? 'on' : 'off'}`, steps: { 'saving the switch': Date.now() - at } })
  return c.json(info)
}
export const updateSettings = async (c: Ctx) =>
  c.json(await updatePluginSettings(c.var.ctx, param(c, 'name'), await body(c, UpdatePluginSettingsInput)))
/** The impact report shown before turning a plugin off. */
export const impact = async (c: Ctx) => c.json(await getPluginImpact(c.var.ctx, param(c, 'name')))
export async function turnOff(c: Ctx) {
  const input = await body(c, TurnOffPluginInput)
  const at = Date.now()
  const impact = await turnOffPlugin(c.var.ctx, param(c, 'name'), input)
  await c.var.runtime.reloadUploadedPlugins({ action: `turning ${param(c, 'name')} off`, steps: { 'saving the switch': Date.now() - at } })
  return c.json(impact)
}

export async function exportData(c: Ctx) {
  const name = param(c, 'name')
  return download(c, `${name}-${stamp()}.json`, (await exportPluginData(c.var.ctx, name)).data)
}

export const uninstall = async (c: Ctx) => c.json(await uninstallPlugin(c.var.ctx, param(c, 'name'), await body(c, UninstallPluginInput)))
