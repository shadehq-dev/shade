import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { appearanceOf, SetAppearanceInput, type Appearance } from '../../../team/team/shared/index.ts'
import { readOwnTheme, storeOwnTheme } from '../../../team/team/server/index.ts'
import { registerMediaUsers, hasContent, type MediaUser } from '../../../../kernel/references/index.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import { DEFAULT_SETTINGS, PublishedSettings, SiteSettings, UpdateSiteSettingsInput, type Languages, type SiteSettingsView } from '../shared/settings.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { eq } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import { rebuildPortQuiet } from '../../../../kernel/service-ports.ts'
import { assertUnchangedSince, conflict, fromZodError, INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { isReadOnlyTransaction } from '../../../../kernel/data/scoped.ts'
import { log } from '../../../../kernel/log.ts'
import { assertCan, assertInPerson, assertSignedIn } from '../../../../kernel/permissions.ts'
import { emitEvent, recordAudit } from '../../../../kernel/events/index.ts'
import './events.ts'
import { settings as settingsTable } from './settings.sql.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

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

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** The stored settings as read, and the paths of stored values that no longer fit (`timeZone`, `defaultSeo.image`). */
interface ReadSettings {
  settings: SiteSettings
  unfit: string[]
}

/** The unfit sets already warned about, so a read on every request logs each once per process. */
const warned = new Set<string>()

/**
 * Stored settings, field by field: a missing field (added since the row was saved) takes its default, and so does one
 * that no longer fits, for example a time zone the runtime's ICU no longer knows after a Node upgrade. Only that field:
 * the others are kept, and a warning is logged.
 */
function readSettings(stored: unknown): ReadSettings {
  const value = isRecord(stored) ? stored : {}
  const unfit: string[] = []
  const field = (schema: { safeParse: (raw: unknown) => { success: boolean, data?: unknown } }, raw: unknown, fallback: unknown, path: string): unknown => {
    if (raw === undefined) return fallback
    const parsed = schema.safeParse(raw)
    if (parsed.success) return parsed.data
    unfit.push(path)
    return fallback
  }
  const seoShape = SiteSettings.shape.defaultSeo.shape
  const seo = isRecord(value.defaultSeo) ? value.defaultSeo : {}
  if (value.defaultSeo !== undefined && !isRecord(value.defaultSeo)) unfit.push('defaultSeo')
  const read = {
    ...Object.fromEntries((Object.keys(SiteSettings.shape) as (keyof SiteSettings)[]).filter(key => key !== 'defaultSeo')
      .map(key => [key, field(SiteSettings.shape[key], value[key], DEFAULT_SETTINGS[key], key)])),
    defaultSeo: Object.fromEntries((Object.keys(seoShape) as (keyof SiteSettings['defaultSeo'])[])
      .map(key => [key, field(seoShape[key], seo[key], DEFAULT_SETTINGS.defaultSeo[key], `defaultSeo.${key}`)]))
  }
  if (unfit.length && !warned.has(unfit.join())) {
    warned.add(unfit.join())
    log.warn(`Stored site settings no longer fit, read as their defaults until an admin saves them: ${unfit.join(', ')}`)
  }
  // Each field fits on its own, so the whole does (parsed for its type).
  return { settings: SiteSettings.parse(read), unfit }
}

/**
 * The row to write: the new settings, except stored values that no longer fit and that this update does not replace.
 * Those are written back as they were, never as the defaults they were read as, which no admin has seen saved.
 */
function toStore(next: SiteSettings, stored: unknown, unfit: readonly string[], patch: Omit<UpdateSiteSettingsInput, 'baseUpdatedAt'>): Record<string, unknown> {
  const value = isRecord(stored) ? stored : {}
  const row: Record<string, unknown> = { ...next, defaultSeo: { ...next.defaultSeo } }
  for (const path of unfit) {
    const [key, seoKey] = path.split('.') as [string, string | undefined]
    if (!seoKey && !(key in patch)) row[key] = value[key]
    if (seoKey && !(patch.defaultSeo && seoKey in patch.defaultSeo) && isRecord(value.defaultSeo)) (row.defaultSeo as Record<string, unknown>)[seoKey] = value.defaultSeo[seoKey]
  }
  return row
}

/**
 * Site settings, for the Settings screen, with when they were last saved (`updatedAt`, which its saves send back).
 * - Permission: `settings.read`. No row → `DEFAULT_SETTINGS`, `updatedAt` null.
 * - The site gets `PublishedSettings` through the read API, and editors through `getPublicSettings`. The site's build
 *   webhook and its Preview address are the website module's settings since decision 0012.
 */
export async function getSettings(ctx: ServiceContext): Promise<SiteSettingsView> {
  assertCan(ctx.actor, 'settings.read')
  const [row] = await db(ctx).select().from(settingsTable).where(eq(settingsTable.id, ROW_ID))
  return row ? { ...readSettings(row.values).settings, updatedAt: row.updatedAt.toISOString() } : { ...DEFAULT_SETTINGS, updatedAt: null }
}

/**
 * What every editor may know of the settings (decision 15): the site's name, URL and languages (`PublishedSettings`,
 * no SEO defaults), for "View on site" and the like. Permission `content.read`.
 */
export async function getPublicSettings(ctx: ServiceContext): Promise<PublishedSettings> {
  assertCan(ctx.actor, 'content.read')
  return PublishedSettings.parse(await readSiteSettings(ctx))
}

/**
 * Partially updates site settings.
 * - Permission: `settings.update`. Validated with `UpdateSiteSettingsInput`; merged onto the current
 *   values (`defaultSeo` merged one level deep, so any of its fields may be sent alone) and re-validated as a whole
 *   with `SiteSettings`. A stored value that no longer fits stays stored as it was until the update replaces it.
 * - `languages` and `translations` are each sent whole: a save that changes either is checked against the
 *   `baseUpdatedAt` it sends (CONFLICT `common.errors.changedMeanwhile` when someone saved the settings since), so a
 *   language another admin added meanwhile is not dropped. The other settings are single values, not checked.
 * - Upserts row id 1. Audits `settings.update` with the changed paths.
 * - Requests a rebuild after commit when anything changed; a changed Site URL is announced on the `site` channel.
 */
export async function updateSettings(ctx: ServiceContext, input: UpdateSiteSettingsInput): Promise<SiteSettings> {
  assertCan(ctx.actor, 'settings.update')
  const { baseUpdatedAt, ...parsed } = parseInput(UpdateSiteSettingsInput, input)
  // `.partial()` keeps the schema's defaults, so parsing fills in fields the caller never sent (a missing
  // `translations` would wipe the saved ones). Keep only the keys that were sent.
  const sent = (input ?? {}) as Record<string, unknown>
  const patch: Omit<UpdateSiteSettingsInput, 'baseUpdatedAt'> = {}
  for (const key of Object.keys(parsed) as (keyof typeof parsed)[]) {
    if (key in sent) (patch as Record<string, unknown>)[key] = parsed[key]
  }
  if (patch.defaultSeo && sent.defaultSeo && typeof sent.defaultSeo === 'object') {
    const sentSeo = sent.defaultSeo as Record<string, unknown>
    patch.defaultSeo = Object.fromEntries(Object.entries(patch.defaultSeo).filter(([key]) => key in sentSeo))
  }
  let changed: string[] = []
  let next: SiteSettings = DEFAULT_SETTINGS
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID)).for('update')
    const { settings: current, unfit } = row ? readSettings(row.values) : { settings: DEFAULT_SETTINGS, unfit: [] }
    const merged = { ...current, ...patch, defaultSeo: { ...current.defaultSeo, ...(patch.defaultSeo ?? {}) } }
    const parsed = SiteSettings.safeParse(merged)
    if (!parsed.success) {
      throw fromZodError(parsed.error)
    }
    next = parsed.data
    changed = changedPaths(current, next)
    if (!changed.length) return
    if (changed.some(path => ['languages', 'translations'].some(key => path === key || path.startsWith(`${key}.`)))) assertUnchangedSince(baseUpdatedAt, row?.updatedAt ?? null)
    // A first entry being created holds this lock shared (`holdDefaultLanguage`): the change waits for it, then sees it.
    if (next.languages.default !== current.languages.default) await advisoryLock(tx, DEFAULT_LANGUAGE_LOCK)
    if (next.languages.default !== current.languages.default && await hasContent(inTx)) {
      throw conflict({ key: 'settings.errors.defaultLanguageLocked' }, 'The default language cannot change once there is content: every stored text is in it')
    }
    const values = toStore(next, row?.values, unfit, patch)
    await tx.insert(settingsTable)
      .values({ id: ROW_ID, values, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: settingsTable.id, set: { values, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    forgetSettingsRead()
    // Audited by the `settings.settings.saved` event's audit line (events.ts): `settings.update`.
    // The modules' cache hears this and clears its `site` tag (decision 0007 point 3).
    await emitEvent(withDb(ctx, tx), 'settings.settings.saved', { type: 'settings', id: String(ROW_ID) }, { changed })
  })
  if (changed.length) {
    rebuildPortQuiet(ctx).request('update site settings', ctx.actor?.id ?? null)
    // Every container reads the Site URL again (CORS, user sign-in, the admin's frames; decision 0007 point 3), and
    // the time zone (the modules' cron schedules without one of their own run in it; decision 0013 point 13).
    if (changed.some(path => ['siteUrl', 'timeZone'].some(key => path === key || path.startsWith(`${key}.`)))) announce(ctx, 'site', 'settings')
  }
  return next
}

const DEFAULT_LANGUAGE_LOCK = 'settings.language'

/**
 * Keeps the default language as it is until `tx` ends, for a write that stores content in it (creating an entry): a
 * change of the default language waits for it and then finds the content, so the first entry can't be stored while
 * the default language changes (the concurrency pass, 13 November 2026). Shared: such writes don't wait for each other.
 */
export async function holdDefaultLanguage(ctx: DataContext): Promise<void> {
  await advisoryLock(db(ctx), DEFAULT_LANGUAGE_LOCK, { shared: true })
}

/** What a request read of the settings row (`withSettingsRead`): the read, shared by every service that asks. */
const requestReads = new AsyncLocalStorage<{ settings?: Promise<SiteSettings> }>()

/**
 * Runs `work`, one API request (read and publish speed RP4), reading the settings row at most once outside transactions:
 * the content API asked for it several times a request (the language, the list, the site data, the read models). A read
 * in a transaction still reads (but for a read-only one, `isReadOnlyTransaction`: the content API's request, a module's
 * read model), and a change of the settings in the request forgets what was read; the next request reads
 * again. Only for a request: a process or a schedule runs much longer than a settings change takes to matter.
 */
export function withSettingsRead<T>(work: () => T): T {
  return requestReads.run({}, work)
}

/** Forgets the request's read of the settings (they changed in it). */
function forgetSettingsRead(): void {
  const memo = requestReads.getStore()
  if (memo) memo.settings = undefined
}

async function readRow(db: DbOrTx): Promise<SiteSettings> {
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID))
  return row ? readSettings(row.values).settings : DEFAULT_SETTINGS
}

/**
 * The site settings without a permission check, for other services (public read models). Once per request outside
 * transactions (`withSettingsRead`): the same object for every caller then, so treat it as read-only.
 */
export async function readSiteSettings(ctx: DataContext): Promise<SiteSettings> {
  // A read-only transaction can change nothing, so it reads what the request read. Any other transaction reads the row
  // itself: one that took a lock first must see what was committed while it waited.
  const settings = db(ctx)
  const memo = settings instanceof PgTransaction && !isReadOnlyTransaction(settings) ? undefined : requestReads.getStore()
  if (!memo) return readRow(settings)
  memo.settings ??= readRow(settings).catch((error: unknown) => {
    memo.settings = undefined
    throw error
  })
  return memo.settings
}

/** The site's languages without a permission check, for other services (entries read and save per language). */
export async function readLanguages(ctx: DataContext): Promise<Languages> {
  return (await readSiteSettings(ctx)).languages
}

/**
 * The language to read in: `undefined` for the default language (or a request without one); VALIDATION for a code that
 * is not one of the site's languages, a hidden one included.
 */
export async function checkedLocale(ctx: DataContext, locale: string | undefined): Promise<string | undefined> {
  if (!locale) return undefined
  const languages = await readLanguages(ctx)
  if (locale === languages.default) return undefined
  if (!languages.others.some(other => other.code === locale)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'locale', message: `"${locale}" is not one of the site's languages` }])
  return locale
}

/**
 * The site's languages, for editors (language switch) and the site. Permission `content.read`, which every role
 * has: unlike the other settings, languages are not admin-only.
 */
export async function getLanguages(ctx: ServiceContext): Promise<Languages> {
  assertCan(ctx.actor, 'content.read')
  return readLanguages(ctx)
}

/**
 * The language a public read asks for: `undefined` for the default language (or none asked); NOT_FOUND for a
 * hidden or unknown code. For every public read (entries, media, pages).
 */
export async function publicLanguage(ctx: DataContext, locale: string | undefined): Promise<string | undefined> {
  if (!locale) return undefined
  const { languages } = await readSiteSettings(ctx)
  if (locale === languages.default) return undefined
  if (!languages.others.some(other => other.visible && other.code === locale)) throw notFound({ key: 'settings.errors.noLanguage', params: { locale } }, `The site has no language "${locale}"`)
  return locale
}

// The default social image is the settings' own use of a media item (review foundation 7): answered here, as entries
// answer for theirs, so media never reads the settings' row.
registerMediaUsers('settings', own(async (db, mediaId): Promise<MediaUser[]> => {
  const [row] = await db.select({ values: settingsTable.values }).from(settingsTable)
  return readSettings(row?.values).settings.defaultSeo.image?.mediaId === mediaId
    ? [{ kind: 'settings', collection: null, id: 'settings', title: 'Site settings', in: ['latest', 'published'], locations: ['defaultSeo.image'] }]
    : []
}))

/**
 * The admin's theme in use for the signed-in team member (decision 0012 point 12): their own, the team's default and
 * the one that applies (own, else the team's, else the Sheet preset). Any signed-in team member; the team's default
 * is no secret. A stored theme that no longer fits (the contrast rules changed) reads as not set.
 */
export async function getAppearance(ctx: ServiceContext): Promise<Appearance> {
  assertSignedIn(ctx.actor)
  return currentAppearance(db(ctx), ctx)
}

async function currentAppearance(db: DbOrTx, ctx: ServiceContext): Promise<Appearance> {
  const own = ctx.actor ? await readOwnTheme(withDb(ctx, db), ctx.actor.id) : null
  return appearanceOf({ own, team: (await readSiteSettings(withDb(ctx, db))).teamTheme })
}

/**
 * Saves the signed-in team member's own theme, or resets it with `{ theme: null }` (any role; it is their own
 * preference, as their language is). Validated with `Theme`, which refuses a low contrast. Audited as `team.update`
 * on themselves when it changed. Answers the theme now in use.
 */
export async function setOwnAppearance(ctx: ServiceContext, input: SetAppearanceInput): Promise<Appearance> {
  assertInPerson(ctx.actor)
  const { theme } = parseInput(SetAppearanceInput, input)
  await storeOwnTheme(ctx, ctx.actor.id, theme)
  return currentAppearance(db(ctx), ctx)
}

/**
 * Saves the team's default theme, or resets it with `{ theme: null }`. Permission `settings.update`; validated with
 * `Theme`. Only this route writes it: `updateSettings` never takes it. Audited as `settings.update`. Answers the theme
 * now in use for the caller.
 */
export async function setTeamAppearance(ctx: ServiceContext, input: SetAppearanceInput): Promise<Appearance> {
  assertCan(ctx.actor, 'settings.update')
  const { theme } = parseInput(SetAppearanceInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select().from(settingsTable).where(eq(settingsTable.id, ROW_ID)).for('update')
    if (JSON.stringify(readSettings(row?.values).settings.teamTheme) === JSON.stringify(theme)) return
    // Only this key is written: the rest of the row stays as it is (a missing field reads as its default).
    const stored = row?.values
    const values = { ...(isRecord(stored) ? stored : {}), teamTheme: theme }
    await tx.insert(settingsTable)
      .values({ id: ROW_ID, values, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: settingsTable.id, set: { values, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
    forgetSettingsRead()
    await recordAudit(inTx, ctx, { action: 'settings.update', targetType: 'settings', summary: theme ? 'Changed the default admin theme' : 'Reset the default admin theme', meta: { changed: ['teamTheme'] } })
  })
  return currentAppearance(db(ctx), ctx)
}
