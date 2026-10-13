import {
  createLayoutPreviewLink,
  createThemePreviewLink,
  listDataSources,
  getLanguages, getPublicSettings, getSettings,
  getClientCss,
  getTheme,
  listAiChanges,
  listBlockTypes,
  listDeploys,
  requestDeploy,
  revertAiChange,
  updateSettings,
  updateClientCss,
  updateTheme
} from '@shadecms/shade/core'
import type {
  UpdateSiteSettingsInput
} from '@shadecms/shade/schema'
import {
  AiChangeQuery,
  ClientCss,
  LayoutPreviewInput,
  ListQuery,
  RevertAiChangeQuery,
  ThemeTokens
} from '@shadecms/shade/schema'
import { Hono } from 'hono'
import type { AppEnv } from '../../http/env'
import { body, param, query, rawBody } from '../../http/input'

/** /api/theme, /api/settings, /api/languages, /api/blocks, /api/deploys, /api/ai-changes */
export const contentRoutes = new Hono<AppEnv>()
  .get('/theme', async c => c.json(await getTheme(c.var.ctx)))
  .put('/theme', async c => c.json(await updateTheme(c.var.ctx, await body(c, ThemeTokens))))
  // The client's own CSS on top of the theme (decision 0018).
  .get('/theme/css', async c => c.json(await getClientCss(c.var.ctx)))
  .put('/theme/css', async c => c.json(await updateClientCss(c.var.ctx, await body(c, ClientCss))))
  /** `{ token, url, expiresAt }`: the home page on the site's /preview, for the theme editor's live preview. */
  .post('/theme/preview', async c => c.json(await createThemePreviewLink(c.var.ctx, c.var.runtime.config.APP_SECRET)))
  // The header and footer editors' preview: the home page in the language being edited (decision 0008).
  .post('/layout/preview', async c => c.json(await createLayoutPreviewLink(c.var.ctx, c.var.runtime.config.APP_SECRET, (await body(c, LayoutPreviewInput)).locale)))
  .get('/settings', async c => c.json(await getSettings(c.var.ctx)))
  // Name, URL and languages for every editor (decision 15); the rest of the settings stay admin-only.
  .get('/settings/public', async c => c.json(await getPublicSettings(c.var.ctx)))
  .get('/languages', async c => c.json(await getLanguages(c.var.ctx)))
  // Raw: the service keeps only the keys that were sent (parsing here would fill in defaults and reset the rest).
  .patch('/settings', async c => c.json(await updateSettings(c.var.ctx, await rawBody(c) as UpdateSiteSettingsInput)))
  /** Block definitions without Zod schemas (serializable) for the editor. */
  .get('/blocks', async c => c.json(await listBlockTypes(c.var.ctx)))
  /** Data sources for data blocks: settings forms and item fields (decision 0013). */
  .get('/data-sources', async c => c.json(await listDataSources(c.var.ctx)))
  .get('/deploys', async c => c.json(await listDeploys(c.var.ctx, query(c, ListQuery))))
  /** "Deploy now": fires the webhook immediately. */
  .post('/deploys', async (c) => {
    await requestDeploy(c.var.ctx)
    return c.json({ ok: true }, 202)
  })
  .get('/ai-changes', async c => c.json(await listAiChanges(c.var.ctx, query(c, AiChangeQuery))))
  .post('/ai-changes/:versionId/revert', async c => c.json(await revertAiChange(c.var.ctx, param(c, 'versionId'), query(c, RevertAiChangeQuery))))
