import {
  createLayoutPreviewLink,
  createThemePreviewLink,
  getClientCss,
  getLanguages,
  getPublicSettings,
  getSettings,
  getTheme,
  listDataSources,
  updateClientCss,
  updateSettings,
  updateTheme
} from '@shadestack/core/services'
import type { UpdateSiteSettingsInput } from '@shadestack/core/schema'
import { ClientCss, LayoutPreviewInput, ThemeTokens } from '@shadestack/core/schema'
import type { Ctx } from '../env'
import { body, rawBody } from '../input'

/** Theme, site settings and languages (routes/api.ts: /api/theme, /api/settings, /api/languages). */
export const theme = async (c: Ctx) => c.json(await getTheme(c.var.ctx))
export const updateThemeTokens = async (c: Ctx) => c.json(await updateTheme(c.var.ctx, await body(c, ThemeTokens)))
// The client's own CSS on top of the theme (decision 0018).
export const css = async (c: Ctx) => c.json(await getClientCss(c.var.ctx))
export const updateCss = async (c: Ctx) => c.json(await updateClientCss(c.var.ctx, await body(c, ClientCss)))
/** `{ token, url, expiresAt }`: the home page on the site's /preview, for the theme editor's live preview. */
export const themePreview = async (c: Ctx) => c.json(await createThemePreviewLink(c.var.ctx, c.var.runtime.config.APP_SECRET))
// The header and footer editors' preview: the home page in the language being edited (decision 0008).
export const layoutPreview = async (c: Ctx) =>
  c.json(await createLayoutPreviewLink(c.var.ctx, c.var.runtime.config.APP_SECRET, (await body(c, LayoutPreviewInput)).locale))

export const show = async (c: Ctx) => c.json(await getSettings(c.var.ctx))
// Name, URL and languages for every editor (decision 15); the rest of the settings stay admin-only.
export const publicSettings = async (c: Ctx) => c.json(await getPublicSettings(c.var.ctx))
export const languages = async (c: Ctx) => c.json(await getLanguages(c.var.ctx))
// Raw: the service keeps only the keys that were sent (parsing here would fill in defaults and reset the rest).
export const update = async (c: Ctx) => c.json(await updateSettings(c.var.ctx, await rawBody(c) as UpdateSiteSettingsInput))

/** Data sources for data blocks: settings forms and item fields (decision 0013). */
export const dataSources = async (c: Ctx) => c.json(await listDataSources(c.var.ctx))
