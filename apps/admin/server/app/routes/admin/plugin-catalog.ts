import { listEnabledPlugins, listPlugins, setPluginEnabled, updatePluginSettings } from '@shadecms/shade/core'
import { SetPluginEnabledInput, UpdatePluginSettingsInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param } from '../../http/input'

/**
 * /api/plugin-catalog: the Plugins page (decision 0011). Separate from /api/plugins/<name>/*, where the plugins'
 * own routes live.
 */
export const pluginCatalogRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await listPlugins(c.var.ctx)))
  /** Names of the plugins that are on: the admin hides what belongs to the others. Any signed-in user. */
  .get('/enabled', async c => c.json(await listEnabledPlugins(c.var.ctx)))
  .put('/:name/enabled', async c => c.json(await setPluginEnabled(c.var.ctx, param(c, 'name'), await body(c, SetPluginEnabledInput))))
  .put('/:name/settings', async c => c.json(await updatePluginSettings(c.var.ctx, param(c, 'name'), await body(c, UpdatePluginSettingsInput))))
