import {
  deletePluginBackup,
  exportPluginData,
  getPluginBackup,
  getPluginImpact,
  listEnabledPlugins,
  listPluginBackups,
  listPlugins,
  setPluginEnabled,
  turnOffPlugin,
  uninstallPlugin,
  updatePluginSettings
} from '@shadecms/shade/core'
import { SetPluginEnabledInput, TurnOffPluginInput, UninstallPluginInput, UpdatePluginSettingsInput } from '@shadecms/shade/schema'
import type { Context } from 'hono'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param } from '../../http/input'

/** A JSON file to save, never cached (it may hold personal data). */
function download(c: Context<AppEnv>, filename: string, data: unknown): Response {
  c.header('Content-Disposition', `attachment; filename="${filename}"`)
  c.header('Cache-Control', 'no-store')
  return c.json(data)
}

const stamp = () => new Date().toISOString().slice(0, 10)

/**
 * /api/plugin-catalog: the Plugins page (decision 0011). Separate from /api/plugins/<name>/*, where the plugins'
 * own routes live.
 */
export const pluginCatalogRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await listPlugins(c.var.ctx)))
  /** Names of the plugins that are on: the admin hides what belongs to the others. Any signed-in user. */
  .get('/enabled', async c => c.json(await listEnabledPlugins(c.var.ctx)))
  .get('/backups', async c => c.json(await listPluginBackups(c.var.ctx)))
  .get('/backups/:id', async c => download(c, `plugin-backup-${param(c, 'id')}.json`, await getPluginBackup(c.var.ctx, param(c, 'id'))))
  .delete('/backups/:id', async (c) => {
    await deletePluginBackup(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })
  .put('/:name/enabled', async c => c.json(await setPluginEnabled(c.var.ctx, param(c, 'name'), await body(c, SetPluginEnabledInput))))
  .put('/:name/settings', async c => c.json(await updatePluginSettings(c.var.ctx, param(c, 'name'), await body(c, UpdatePluginSettingsInput))))
  /** The impact report shown before turning a plugin off. */
  .get('/:name/impact', async c => c.json(await getPluginImpact(c.var.ctx, param(c, 'name'))))
  .post('/:name/turn-off', async c => c.json(await turnOffPlugin(c.var.ctx, param(c, 'name'), await body(c, TurnOffPluginInput))))
  .get('/:name/export', async (c) => {
    const name = param(c, 'name')
    return download(c, `${name}-${stamp()}.json`, (await exportPluginData(c.var.ctx, name)).data)
  })
  .post('/:name/uninstall', async c => c.json(await uninstallPlugin(c.var.ctx, param(c, 'name'), await body(c, UninstallPluginInput))))
