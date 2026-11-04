import { teamMemberIdOf } from '../../../kernel/actor'
import { registerMediaUsers, hasContent } from '../../references/server'
import type { DbOrTx } from '../../../kernel/db'
import { DEFAULT_SETTINGS, PublishedSettings, SiteSettings, UpdateSiteSettingsInput, type Languages } from '../shared/settings'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import { announce } from '../../../kernel/coordination/follow'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { recordAudit } from '../../audit/server'
import { settings as settingsTable } from './settings.sql'

const ROW_ID = 1

/** Paths (`colors.primary`) whose values differ between two plain objects. */
function changedPaths(before: unknown, after: unknown, base = ''): string[] {
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    return [...keys].flatMap(key => changedPaths(
      (before as Record<string, unknown>)[key],
      (after as Record<string, unknown>)[key],
      base ? `${base}.${key}` : key
    ))
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [base]
}

/** Stored settings merged onto the defaults (a row may lack keys added since it was saved). */
function readSettings(stored: unknown): SiteSettings {
  const value = (stored ?? {}) as Partial<SiteSettings>
  const merged = { ...DEFAULT_SETTINGS, ...value, defaultSeo: { ...DEFAULT_SETTINGS.defaultSeo, ...(value.defaultSeo ?? {}) } }
  const parsed = SiteSettings.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

/**
 * Site settings, for the Settings screen.
 * - Permission: `settings.read`. No row → `DEFAULT_SETTINGS`.
 * - The site gets `PublishedSettings` through the read API, and editors through `getPublicSettings`. The site's build
 *   webhook and its Preview address are the website plugin's settings since decision 0013.
 */
export async function getSettings(ctx: ServiceContext): Promise<SiteSettings> {
  assertCan(ctx.actor, 'settings.read')
  const [row] = await ctx.db.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID))
  return row ? readSettings(row.values) : DEFAULT_SETTINGS
}

/**
 * What every editor may know of the settings (decision 15): the site's name, URL and languages (`PublishedSettings`,
 * no SEO defaults), for "View on site" and the like. Permission `content.read`.
 */
export async function getPublicSettings(ctx: ServiceContext): Promise<PublishedSettings> {
  assertCan(ctx.actor, 'content.read')
  return PublishedSettings.parse(await readSiteSettings(ctx.db))
}

/**
 * Partially updates site settings.
 * - Permission: `settings.update`. Validated with `UpdateSiteSettingsInput`; merged onto the current
 *   values (`defaultSeo` merged one level deep) and re-validated as a whole with `SiteSettings`.
 * - Upserts row id 1. Audits `settings.update` with the changed paths.
 * - Requests a rebuild after commit when anything changed; a changed Site URL is announced on the `site` channel.
 */
export async function updateSettings(ctx: ServiceContext, input: UpdateSiteSettingsInput): Promise<SiteSettings> {
  assertCan(ctx.actor, 'settings.update')
  const parsed = parseInput(UpdateSiteSettingsInput, input)
  // `.partial()` keeps the schema's defaults, so parsing fills in fields the caller never sent (a missing
  // `translations` would wipe the saved ones). Keep only the keys that were sent.
  const sent = (input ?? {}) as Record<string, unknown>
  const patch: Partial<SiteSettings> = {}
  for (const key of Object.keys(parsed) as (keyof SiteSettings)[]) {
    if (key in sent) (patch as Record<string, unknown>)[key] = parsed[key]
  }
  if (patch.defaultSeo && sent.defaultSeo && typeof sent.defaultSeo === 'object') {
    const sentSeo = sent.defaultSeo as Record<string, unknown>
    patch.defaultSeo = Object.fromEntries(Object.entries(patch.defaultSeo).filter(([key]) => key in sentSeo)) as SiteSettings['defaultSeo']
  }
  let changed: string[] = []
  let next: SiteSettings = DEFAULT_SETTINGS
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID)).for('update')
    const current = row ? readSettings(row.values) : DEFAULT_SETTINGS
    const merged = { ...current, ...patch, defaultSeo: { ...current.defaultSeo, ...(patch.defaultSeo ?? {}) } }
    const parsed = SiteSettings.safeParse(merged)
    if (!parsed.success) {
      throw validation('Invalid input', parsed.error.issues.map(issue => ({ path: issue.path.map(String).join('.'), message: issue.message })))
    }
    next = parsed.data
    changed = changedPaths(current, next)
    if (!changed.length) return
    if (next.languages.default !== current.languages.default && await hasContent(tx)) {
      throw conflict('The default language cannot change once there is content: every stored text is in it')
    }
    await tx.insert(settingsTable)
      .values({ id: ROW_ID, values: next, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: settingsTable.id, set: { values: next, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: 'settings.update',
      targetType: 'settings',
      summary: 'Updated the site settings',
      meta: { changed }
    })
  })
  if (changed.length) {
    ctx.rebuild.request('update site settings', ctx.actor?.id)
    // Every container reads the Site URL again (CORS, user sign-in, the admin's frames; decision 0003 point 3), and
    // the time zone (the plugins' cron schedules without one of their own run in it; decision 0010 point 17).
    if (changed.some(path => ['siteUrl', 'timeZone'].some(key => path === key || path.startsWith(`${key}.`)))) announce(ctx, 'site', 'settings')
  }
  return next
}

/** The site settings without a permission check, for other services (public read models). */
export async function readSiteSettings(db: DbOrTx): Promise<SiteSettings> {
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID))
  return row ? readSettings(row.values) : DEFAULT_SETTINGS
}

/** The site's languages without a permission check, for other services (entries read and save per language). */
export async function readLanguages(db: DbOrTx): Promise<Languages> {
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID))
  return (row ? readSettings(row.values) : DEFAULT_SETTINGS).languages
}

/**
 * The site's languages, for editors (language switch) and the site. Permission `content.read`, which every role
 * has: unlike the other settings, languages are not admin-only.
 */
export async function getLanguages(ctx: ServiceContext): Promise<Languages> {
  assertCan(ctx.actor, 'content.read')
  const [row] = await ctx.db.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID))
  return (row ? readSettings(row.values) : DEFAULT_SETTINGS).languages
}

/**
 * The language a public read asks for: `undefined` for the default language (or none asked); NOT_FOUND for a
 * hidden or unknown code. For every public read (entries, media, pages).
 */
export async function publicLanguage(db: DbOrTx, locale: string | undefined): Promise<string | undefined> {
  if (!locale) return undefined
  const { languages } = await readSiteSettings(db)
  if (locale === languages.default) return undefined
  if (!languages.others.some(other => other.visible && other.code === locale)) throw notFound({ key: 'settings.errors.noLanguage', params: { locale } }, `The site has no language "${locale}"`)
  return locale
}

// The default social image is the settings' own use of a media item (review foundation 7): answered here, as entries
// answer for theirs, so media never reads the settings' row.
registerMediaUsers('settings', async (db, mediaId) => {
  const [row] = await db.select({ values: settingsTable.values }).from(settingsTable)
  return readSettings(row?.values).defaultSeo.image?.mediaId === mediaId
    ? [{ kind: 'settings', collection: null, id: 'settings', title: 'Site settings', in: ['latest', 'published'], locations: ['defaultSeo.image'] }]
    : []
})
