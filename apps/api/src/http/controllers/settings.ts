import {
  aboutShade,
  getLanguages,
  getPublicSettings,
  getSettings,
  listBlockTypes,
  listDataSources,
  updateSettings
} from '@shadestack/core/services'
import type { UpdateSiteSettingsInput } from '@shadestack/core/schema'
import { aboutFiles } from '../../about'
import type { Ctx } from '../env'
import { rawBody } from '../input'

/** SHADE's version, licence, NOTICE and third-party licences, for the About screen (decision 0020): every signed-in team member. */
export const about = async (c: Ctx) => c.json(aboutShade(c.var.ctx, await aboutFiles()))

/** Site settings and languages (routes/api.ts: /api/settings, /api/languages). */
export const show = async (c: Ctx) => c.json(await getSettings(c.var.ctx))
// Name, URL and languages for every editor (decision 15); the rest of the settings stay admin-only.
export const publicSettings = async (c: Ctx) => c.json(await getPublicSettings(c.var.ctx))
export const languages = async (c: Ctx) => c.json(await getLanguages(c.var.ctx))
// Raw: the service keeps only the keys that were sent (parsing here would fill in defaults and reset the rest).
export const update = async (c: Ctx) => c.json(await updateSettings(c.var.ctx, await rawBody(c) as UpdateSiteSettingsInput))

/** Data sources for data blocks: settings forms and item fields (decision 0005). */
export const dataSources = async (c: Ctx) => c.json(await listDataSources(c.var.ctx))
/** Block types with their fields and variants, for the blocks field's editor. */
export const blockTypes = async (c: Ctx) => c.json(await listBlockTypes(c.var.ctx))
