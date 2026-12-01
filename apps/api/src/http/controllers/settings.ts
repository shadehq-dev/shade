import {
  getAppearance,
  setOwnAppearance,
  setTeamAppearance,
  getLanguages,
  getMaintenance,
  getUsage,
  setMaintenanceMode,
  getPublicSettings,
  getSettings,
  listFeatures,
  resumeFeature as resumeFeatureService,
  setFeature,
  updateSettings
} from '@shadestack/core/services'
import { SetAppearanceInput, SetFeatureInput, SetMaintenanceInput, type UpdateSiteSettingsInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param, rawBody } from '../input.ts'

/** Site settings and languages (routes/api.ts: /api/settings, /api/languages). */
export const show = async (c: Ctx) => c.json(await getSettings(c.var.ctx))
// Name, URL and languages for every editor (decision 15); the rest of the settings stay admin-only.
export const publicSettings = async (c: Ctx) => c.json(await getPublicSettings(c.var.ctx))
export const languages = async (c: Ctx) => c.json(await getLanguages(c.var.ctx))
// Raw: the service keeps only the keys that were sent (parsing here would fill in defaults and reset the rest).
export const update = async (c: Ctx) => c.json(await updateSettings(c.var.ctx, await rawBody(c) as UpdateSiteSettingsInput))

/** The optional core features and whether each is on, and the switch (decision 0003 point 20.5; `features.manage`, admins only). */
export const features = async (c: Ctx) => c.json(await listFeatures(c.var.ctx))
export const switchFeature = async (c: Ctx) => c.json(await setFeature(c.var.ctx, param(c, 'name'), await body(c, SetFeatureInput)))

/** Maintenance mode (decision 0004 point 14): its state for any signed-in team member, the switch for `maintenance.manage` (audited). */
export const maintenance = async (c: Ctx) => c.json(await getMaintenance(c.var.ctx))
export const switchMaintenance = async (c: Ctx) => c.json(await setMaintenanceMode(c.var.ctx, await body(c, SetMaintenanceInput)))

/** Resumes a feature SHADE paused after repeated failures (decision 0003 point 20.6; `features.manage`, audited). */
export const resumeFeature = async (c: Ctx) => c.json(await resumeFeatureService(c.var.ctx, param(c, 'name')))

/** The Usage card (decision 0004 point 15): every limit, used and its maximum. Anyone who may read the settings. */
export const usage = async (c: Ctx) => c.json(await getUsage(c.var.ctx))

/** The admin's theme (decision 0012 point 12): the member's own, the team's default and the one in use; each save answers the one in use. */
export const appearance = async (c: Ctx) => c.json(await getAppearance(c.var.ctx))
export const saveOwnAppearance = async (c: Ctx) => c.json(await setOwnAppearance(c.var.ctx, await body(c, SetAppearanceInput)))
export const saveTeamAppearance = async (c: Ctx) => c.json(await setTeamAppearance(c.var.ctx, await body(c, SetAppearanceInput)))
