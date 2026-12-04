import {
  deleteModuleBackup,
  exportModuleData,
  getModuleBackup,
  getModuleImpact,
  getSwitches,
  listModuleBackups,
  listInstalledModules,
  setModuleEnabled,
  turnOffModule,
  uninstallModule,
  updateModuleSettings
} from '@shadestack/core/services'
import { downloadJson } from '../download.ts'
import { SetModuleEnabledInput, TurnOffModuleInput, UninstallModuleInput, UpdateModuleSettingsInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

const stamp = () => new Date().toISOString().slice(0, 10)

/*
 * The Modules page (routes/api.ts: /api/packages/catalog; decision 0011). `catalog` is a reserved module name, so this
 * never meets `/api/packages/<name>/*`, where the modules' own routes live (controllers/modules.ts).
 */
export const index = async (c: Ctx) => c.json(await listInstalledModules(c.var.ctx, c.var.runtime.moduleTrust()))
/** Names of the modules that are on: the admin hides what belongs to the others. Any signed-in user. */
/** The installed modules and the ones that are on, for the admin's switch. */
export const switches = async (c: Ctx) => c.json(await getSwitches(c.var.ctx))
export const backups = async (c: Ctx) => c.json(await listModuleBackups(c.var.ctx))
export const backup = async (c: Ctx) =>
  downloadJson(c, `plugin-backup-${param(c, 'id')}.json`, await getModuleBackup(c.var.ctx, param(c, 'id')))

export async function destroyBackup(c: Ctx) {
  await deleteModuleBackup(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/** Switching, and turning off, start or stop an untrusted module's sandbox at once (routes/api.ts: `reloadsSandbox`). */
export const setEnabled = async (c: Ctx) => c.json(await setModuleEnabled(c.var.ctx, param(c, 'name'), await body(c, SetModuleEnabledInput)))
export const updateSettings = async (c: Ctx) =>
  c.json(await updateModuleSettings(c.var.ctx, param(c, 'name'), await body(c, UpdateModuleSettingsInput)))
/** The impact report shown before turning a module off. */
export const impact = async (c: Ctx) => c.json(await getModuleImpact(c.var.ctx, param(c, 'name')))
export const turnOff = async (c: Ctx) => c.json(await turnOffModule(c.var.ctx, param(c, 'name'), await body(c, TurnOffModuleInput)))

export async function exportData(c: Ctx) {
  const name = param(c, 'name')
  return downloadJson(c, `${name}-${stamp()}.json`, (await exportModuleData(c.var.ctx, name)).data)
}

export const uninstall = async (c: Ctx) => c.json(await uninstallModule(c.var.ctx, param(c, 'name'), await body(c, UninstallModuleInput)))
