import { checkSandboxPackage, exportUntrustedPluginData, getUntrustedPluginPage, getUntrustedPluginSettings, installSandboxPackage, listUntrustedPluginPages, removeUntrustedPlugin, saveUntrustedPluginPage, updateUntrustedPluginSettings, validation } from '@shadestack/core/services'
import { InstallPluginInput, MAX_SANDBOX_PACKAGE_BYTES, RemoveUntrustedPluginInput, SaveUntrustedPluginPageInput, UntrustedPluginSettings } from '@shadestack/core/schema'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param } from '../input'

/*
 * Untrusted plugins (routes/api.ts: /api/plugins/uploads; decision 0007). After every change the sandbox is
 * brought in line at once in this process (other processes follow within seconds).
 */

/** Route middleware: a sandbox package (up to 1 MB) wrapped in JSON. */
export const fileLimit = bodyLimit({
  maxSize: MAX_SANDBOX_PACKAGE_BYTES * 2,
  onError: () => {
    throw validation('The sandbox package is larger than 1 MB')
  }
})

const CheckBody = z.object({ file: z.unknown() })

export const settings = async (c: Ctx) => c.json(await getUntrustedPluginSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateUntrustedPluginSettings(c.var.ctx, await body(c, UntrustedPluginSettings)))

/** What a sandbox package asks for, for the consent screen; nothing is stored. */
export const check = async (c: Ctx) => c.json(await checkSandboxPackage(c.var.ctx, (await body(c, CheckBody)).file))

export async function install(c: Ctx) {
  const consent = await installSandboxPackage(c.var.ctx, await body(c, InstallPluginInput))
  await c.var.runtime.reloadUntrustedPlugins({ action: 'installing an untrusted plugin' })
  return c.json(consent, 201)
}

export async function remove(c: Ctx) {
  await removeUntrustedPlugin(c.var.ctx, param(c, 'name'), await body(c, RemoveUntrustedPluginInput))
  await c.var.runtime.reloadUntrustedPlugins({ action: `removing ${param(c, 'name')}` })
  return c.body(null, 204)
}

/** Admin pages described with fields (decision 0007): the sidebar's list, one page, saving it. */
export const pages = async (c: Ctx) => c.json(await listUntrustedPluginPages(c.var.ctx))
export const page = async (c: Ctx) => c.json(await getUntrustedPluginPage(c.var.ctx, param(c, 'name'), param(c, 'slug')))
export const savePage = async (c: Ctx) => c.json(await saveUntrustedPluginPage(c.var.ctx, param(c, 'name'), param(c, 'slug'), await body(c, SaveUntrustedPluginPageInput)))

/** The plugin's stored data as a file to save, never cached. */
export async function exportData(c: Ctx) {
  const name = param(c, 'name')
  c.header('Content-Disposition', `attachment; filename="${name}-data.json"`)
  c.header('Cache-Control', 'no-store')
  return c.json(await exportUntrustedPluginData(c.var.ctx, name))
}
