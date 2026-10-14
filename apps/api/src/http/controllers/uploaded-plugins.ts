import { checkPluginFile, exportUploadedPluginData, getUploadSettings, installPluginFile, removeUploadedPlugin, updateUploadSettings, validation } from '@shadecms/shade/core'
import { InstallPluginInput, MAX_PLUGIN_FILE_BYTES, RemoveUploadedPluginInput, UploadSettings } from '@shadecms/shade/schema'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param } from '../input'

/*
 * Uploaded plugins (routes/api.ts: /api/plugin-catalog/uploads; decision 0034). After every change the sandbox is
 * brought in line at once in this process (other processes follow within seconds).
 */

/** Route middleware: a plugin file (up to 1 MB) wrapped in JSON. */
export const fileLimit = bodyLimit({
  maxSize: MAX_PLUGIN_FILE_BYTES * 2,
  onError: () => {
    throw validation('The plugin file is larger than 1 MB')
  }
})

const CheckBody = z.object({ file: z.unknown() })

export const settings = async (c: Ctx) => c.json(await getUploadSettings(c.var.ctx))
export const updateSettings = async (c: Ctx) => c.json(await updateUploadSettings(c.var.ctx, await body(c, UploadSettings)))

/** What a plugin file asks for, for the consent screen; nothing is stored. */
export const check = async (c: Ctx) => c.json(await checkPluginFile(c.var.ctx, (await body(c, CheckBody)).file))

export async function install(c: Ctx) {
  const consent = await installPluginFile(c.var.ctx, await body(c, InstallPluginInput))
  await c.var.runtime.reloadUploadedPlugins()
  return c.json(consent, 201)
}

export async function remove(c: Ctx) {
  await removeUploadedPlugin(c.var.ctx, param(c, 'name'), await body(c, RemoveUploadedPluginInput))
  await c.var.runtime.reloadUploadedPlugins()
  return c.body(null, 204)
}

/** The plugin's stored data as a file to save, never cached. */
export async function exportData(c: Ctx) {
  const name = param(c, 'name')
  c.header('Content-Disposition', `attachment; filename="${name}-data.json"`)
  c.header('Cache-Control', 'no-store')
  return c.json(await exportUploadedPluginData(c.var.ctx, name))
}
