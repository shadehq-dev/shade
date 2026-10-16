import { tables, type DbOrTx } from '../../../platform/db'
import { collectionMainTables } from '../../entries/server/model'
import { DEFAULT_SETTINGS, SiteSettings, UpdateSiteSettingsInput, type Languages } from '../shared/settings'
import { ClientCss, DEFAULT_THEME, ThemeTokens } from '../shared/theme'
import { PublicSettings } from '../../publishing/shared/public'
import { eq, inArray, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import { conflict, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'

const ROW_ID = 1

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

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

/** Stored theme JSON with per-section fallback to defaults (older rows may lack newer keys). */
function readTheme(stored: unknown): ThemeTokens {
  const value = (stored ?? {}) as Record<string, unknown>
  const merged: Record<string, unknown> = {}
  for (const [section, defaults] of Object.entries(DEFAULT_THEME)) {
    const current = value[section]
    merged[section] = defaults && typeof defaults === 'object' && !Array.isArray(defaults)
      ? { ...defaults, ...(current && typeof current === 'object' ? current : {}) }
      : current ?? defaults
  }
  const parsed = ThemeTokens.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_THEME
}

/**
 * Current theme tokens.
 * - Permission: `theme.read`.
 * - No row yet → `DEFAULT_THEME`. Stored JSON is parsed with `ThemeTokens`, falling back to defaults
 *   per section if an older row lacks newer keys.
 */
export async function getTheme(ctx: ServiceContext): Promise<ThemeTokens> {
  assertCan(ctx.actor, 'theme.read')
  const [row] = await ctx.db.select().from(tables.theme).where(eq(tables.theme.id, ROW_ID))
  return row ? readTheme(row.tokens) : DEFAULT_THEME
}

/**
 * Replaces the theme tokens (the editor always sends the full object).
 * - Permission: `theme.update`. Validated with `ThemeTokens` — values end up in CSS, so the
 *   schema's hex/font regexes are the injection guard.
 * - Upserts row id 1 (`updated_by` = actor). Audits `theme.update` with the changed token paths.
 * - After commit requests a deploy: the theme is baked into the static site. No change → no write.
 */
export async function updateTheme(ctx: ServiceContext, input: ThemeTokens): Promise<ThemeTokens> {
  assertCan(ctx.actor, 'theme.update')
  const tokens = parseInput(ThemeTokens, input)
  // Every web font must be a WOFF2 file in the media library.
  if (tokens.webFonts.length) {
    const ids = tokens.webFonts.map(font => font.mediaId)
    const found = new Map((await ctx.db.select({ id: tables.media.id, mime: tables.media.mime }).from(tables.media).where(inArray(tables.media.id, ids))).map(row => [row.id, row.mime]))
    const issues = tokens.webFonts.flatMap((font, index) => (found.get(font.mediaId) === 'font/woff2' ? [] : [{ path: `webFonts.${index}.mediaId`, message: 'Choose a WOFF2 font file from the media library' }]))
    if (issues.length) throw validation('Invalid input', issues)
  }
  let changed: string[] = []
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(tables.theme).where(eq(tables.theme.id, ROW_ID)).for('update')
    changed = changedPaths(row ? readTheme(row.tokens) : DEFAULT_THEME, tokens)
    if (!changed.length) return
    await tx.insert(tables.theme)
      .values({ id: ROW_ID, tokens, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: tables.theme.id, set: { tokens, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: 'theme.update',
      targetType: 'theme',
      summary: 'Updated the theme',
      meta: { changed }
    })
  })
  if (changed.length) ctx.deploy.request('update theme', ctx.actor?.id)
  return tokens
}

/** The client's own CSS (decision 0018). Permission `theme.read`. Empty when there is none. */
export async function getClientCss(ctx: ServiceContext): Promise<ClientCss> {
  assertCan(ctx.actor, 'theme.read')
  return { css: await readClientCss(ctx.db) }
}

/** The client's CSS for the public site data; no permission check. */
export async function readClientCss(db: DbOrTx): Promise<string> {
  const [row] = await db.select({ css: tables.theme.customCss }).from(tables.theme).where(eq(tables.theme.id, ROW_ID))
  return row?.css ?? ''
}

/**
 * Saves the client's own CSS (decision 0018). Permission `theme.update` (admins). VALIDATION over 100,000
 * characters or with `</style`. Audited as `theme.update`; the site rebuilds. No change → no write.
 */
export async function updateClientCss(ctx: ServiceContext, input: ClientCss): Promise<ClientCss> {
  assertCan(ctx.actor, 'theme.update')
  const { css } = parseInput(ClientCss, input)
  let changed = false
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(tables.theme).where(eq(tables.theme.id, ROW_ID)).for('update')
    if ((row?.customCss ?? '') === css) return
    changed = true
    await tx.insert(tables.theme)
      .values({ id: ROW_ID, tokens: row ? row.tokens : DEFAULT_THEME, customCss: css, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: tables.theme.id, set: { customCss: css, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, { action: 'theme.update', targetType: 'theme', summary: 'Changed the custom CSS', meta: { characters: css.length } })
  })
  if (changed) ctx.deploy.request('update custom CSS', ctx.actor?.id)
  return { css }
}

/** Stored settings merged onto the defaults (older rows may lack newer keys; a single `locale` became `languages`). */
function readSettings(stored: unknown): SiteSettings {
  const value = (stored ?? {}) as Partial<SiteSettings> & { locale?: string }
  const languages = value.languages ?? (value.locale ? { default: value.locale.split('-')[0]!, others: [] } : DEFAULT_SETTINGS.languages)
  const { locale: _legacy, ...rest } = value
  const merged = { ...DEFAULT_SETTINGS, ...rest, languages, defaultSeo: { ...DEFAULT_SETTINGS.defaultSeo, ...(value.defaultSeo ?? {}) } }
  const parsed = SiteSettings.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

/**
 * The deploy webhook as the admin shows it: its origin and a mask (`https://host/••••••••`), because the rest usually
 * holds a secret token. Sending this value back keeps the stored URL.
 */
export function maskWebhook(url: string | null): string | null {
  if (!url) return null
  try {
    return `${new URL(url).origin}/••••••••`
  } catch {
    return '••••••••'
  }
}

const masked = (settings: SiteSettings): SiteSettings => ({ ...settings, deployWebhookUrl: maskWebhook(settings.deployWebhookUrl) })

/**
 * Site settings, for the Settings screen.
 * - Permission: `settings.read`. No row → `DEFAULT_SETTINGS`.
 * - The deploy webhook comes back masked (`maskWebhook`): the full URL never leaves the server. The site gets
 *   `PublicSettings` (without the webhook) through the read API, and editors through `getPublicSettings`.
 */
export async function getSettings(ctx: ServiceContext): Promise<SiteSettings> {
  assertCan(ctx.actor, 'settings.read')
  const [row] = await ctx.db.select().from(tables.settings).where(eq(tables.settings.id, ROW_ID))
  return masked(row ? readSettings(row.values) : DEFAULT_SETTINGS)
}

/**
 * What every editor may know of the settings (decision 15): the site's name, URL and languages (`PublicSettings`,
 * no webhook, no SEO defaults), for "View on site" and the like. Permission `pages.read`.
 */
export async function getPublicSettings(ctx: ServiceContext): Promise<PublicSettings> {
  assertCan(ctx.actor, 'pages.read')
  return PublicSettings.parse(await readSiteSettings(ctx.db))
}

/**
 * Partially updates site settings.
 * - Permission: `settings.update`. Validated with `UpdateSiteSettingsInput`; merged onto the current
 *   values (`defaultSeo` merged one level deep) and re-validated as a whole with `SiteSettings`.
 * - Upserts row id 1. Audits `settings.update` with the changed paths; `deployWebhookUrl` is a secret URL and
 *   never appears in meta, only that it changed.
 * - Requests a deploy after commit if anything other than `deployWebhookUrl` changed.
 */
export async function updateSettings(ctx: ServiceContext, input: UpdateSiteSettingsInput): Promise<SiteSettings> {
  assertCan(ctx.actor, 'settings.update')
  const parsed = parseInput(UpdateSiteSettingsInput, input)
  // `.partial()` keeps the schema's defaults, so parsing fills in fields the caller never sent (a missing
  // `deployWebhookUrl` would become null and wipe the saved webhook). Keep only the keys that were sent.
  const sent = (input ?? {}) as Record<string, unknown>
  const patch: Partial<SiteSettings> = {}
  for (const key of Object.keys(parsed) as (keyof SiteSettings)[]) {
    if (key in sent) (patch as Record<string, unknown>)[key] = parsed[key]
  }
  // The masked webhook sent back unchanged keeps the stored one.
  if (typeof sent.deployWebhookUrl === 'string' && sent.deployWebhookUrl.endsWith('/••••••••')) delete patch.deployWebhookUrl
  if (patch.defaultSeo && sent.defaultSeo && typeof sent.defaultSeo === 'object') {
    const sentSeo = sent.defaultSeo as Record<string, unknown>
    patch.defaultSeo = Object.fromEntries(Object.entries(patch.defaultSeo).filter(([key]) => key in sentSeo)) as SiteSettings['defaultSeo']
  }
  let changed: string[] = []
  let next: SiteSettings = DEFAULT_SETTINGS
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(tables.settings).where(eq(tables.settings.id, ROW_ID)).for('update')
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
    await tx.insert(tables.settings)
      .values({ id: ROW_ID, values: next, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: tables.settings.id, set: { values: next, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: 'settings.update',
      targetType: 'settings',
      summary: 'Updated the site settings',
      meta: { changed }
    })
  })
  if (changed.some(path => path !== 'deployWebhookUrl')) ctx.deploy.request('update site settings', ctx.actor?.id)
  return masked(next)
}

/** True when any collection has an entry (the default language is then fixed). */
async function hasContent(tx: DbOrTx): Promise<boolean> {
  for (const table of Object.values(collectionMainTables())) {
    const [row] = await tx.select({ found: sql<number>`1` }).from(table).limit(1)
    if (row) return true
  }
  return false
}

/** The site settings without a permission check, for other services (public read models). */
export async function readSiteSettings(db: DbOrTx): Promise<SiteSettings> {
  const [row] = await db.select().from(tables.settings).where(eq(tables.settings.id, ROW_ID))
  return row ? readSettings(row.values) : DEFAULT_SETTINGS
}

/** The site's languages without a permission check, for other services (entries read and save per language). */
export async function readLanguages(db: DbOrTx): Promise<Languages> {
  const [row] = await db.select().from(tables.settings).where(eq(tables.settings.id, ROW_ID))
  return (row ? readSettings(row.values) : DEFAULT_SETTINGS).languages
}

/**
 * The site's languages, for editors (language switch) and the site. Permission `pages.read`, which every role
 * has: unlike the other settings, languages are not admin-only.
 */
export async function getLanguages(ctx: ServiceContext): Promise<Languages> {
  assertCan(ctx.actor, 'pages.read')
  const [row] = await ctx.db.select().from(tables.settings).where(eq(tables.settings.id, ROW_ID))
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
  if (!languages.others.some(other => other.visible && other.code === locale)) throw notFound(`The site has no language "${locale}"`)
  return locale
}
