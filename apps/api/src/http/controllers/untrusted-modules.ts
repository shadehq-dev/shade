import { checkSandboxPackage, exportUntrustedModuleData, getUntrustedModulePage, getUntrustedModuleSettings, installSandboxPackage, listUntrustedModulePages, removeUntrustedModule, saveUntrustedModulePage, updateUntrustedModuleSettings } from '@shadestack/core/services'
import { downloadJson } from '../download.ts'
import { InstallModuleInput, MAX_SANDBOX_PACKAGE_BYTES, RemoveUntrustedModuleInput, SaveUntrustedModulePageInput, UntrustedModuleSettings } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, FileBody, param } from '../input.ts'
import { limitBody } from '../middleware/body-limit.ts'

/*
 * Untrusted modules (routes/api.ts: /api/packages/untrusted; decision 0011). After every change the sandbox is
 * brought in line at once in this process (other processes follow within seconds).
 */

/** Route middleware: a sandbox package (up to 1 MB) wrapped in JSON. */
export const fileLimit = limitBody(MAX_SANDBOX_PACKAGE_BYTES * 2, 'api.errors.sandboxPackageTooLarge', 'The sandbox package is larger than 1 MB')

export const settings = async (c: Ctx) => c.json(await getUntrustedModuleSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateUntrustedModuleSettings(c.var.ctx, await body(c, UntrustedModuleSettings)))

/** What a sandbox package asks for, for the consent screen; nothing is stored. */
export const check = async (c: Ctx) => c.json(await checkSandboxPackage(c.var.ctx, (await body(c, FileBody)).file))

/** Installing and removing reload this container's sandbox before answering (routes/api.ts: `reloadsSandbox`). */
export const install = async (c: Ctx) => c.json(await installSandboxPackage(c.var.ctx, await body(c, InstallModuleInput)), 201)

export async function remove(c: Ctx) {
  await removeUntrustedModule(c.var.ctx, param(c, 'name'), await body(c, RemoveUntrustedModuleInput))
  return c.body(null, 204)
}

/** Admin pages described with fields (decision 0011): the sidebar's list, one page, saving it. */
export const pages = async (c: Ctx) => c.json(await listUntrustedModulePages(c.var.ctx))
export const page = async (c: Ctx) => c.json(await getUntrustedModulePage(c.var.ctx, param(c, 'name'), param(c, 'slug')))
export const savePage = async (c: Ctx) => c.json(await saveUntrustedModulePage(c.var.ctx, param(c, 'name'), param(c, 'slug'), await body(c, SaveUntrustedModulePageInput)))

/** The module's stored data as a file to save, never cached. */
export async function exportData(c: Ctx) {
  const name = param(c, 'name')
  return downloadJson(c, `${name}-data.json`, await exportUntrustedModuleData(c.var.ctx, name))
}
