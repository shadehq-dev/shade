import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { isVisitorAccountsOn } from '../../visitors/server/visitors'
import type { BlockTree } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'
import { conflict, notFound, unauthorized, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { toIso } from '../../../platform/service-helpers'
import { findEntryLinks, findMediaReferences } from '../../../fields/blocks/server'
import { bindTemplate } from '../../../blocks/render'
import { withoutUnavailableBlocks } from '../../../blocks/tree/utils'
import { listBlocks } from '../../../blocks/registry'
import { isAvailable } from '../../../platform/plugins/switch'
import type { PublicEntry } from '../../entries/shared/entries'
import { getPublicEntry, listPublicEntries, uncheckedEntries } from '../../entries/server/collections'
import { setEntryLinks, pages as pagesTable, pagesVersions, pagesVersionsLocales } from '../../entries/server'
import { applyTranslation } from '../../entries/server/translations'
import { getCollection } from '../../entries/shared'
import { getPublishedLayout } from '../../layout/server/layout'
import { settingsIn, type SiteSettings } from '../../settings/shared/settings'
import { getTheme, publicLanguage, readClientCss, readSiteSettings } from '../../settings/server/settings'
import { getPublicMedia, publicMediaById, media as mediaTable } from '../../media/server'
import type { PreviewLink, PublicPage, PublicPageSummary, PublicSiteData } from '../shared/public'
import { hasAddresses, languagesOf, pathOf, publicAddresses, registerAddressSource, type Languages, type PublicAddress } from './addresses'
import { itemTemplates, type ItemTemplate } from './items'
import { publicConsentCategories } from '../../consent/server/consent'
import { pluginContentSources, pluginsOn } from '../../../platform/plugins/loader'
import { signPreviewToken, verifyPreviewToken } from './preview'

export { pathOf } from './addresses'

/*
 * Read models for the public API (the site build and /preview). Callers are API tokens with the `read` scope,
 * whose user needs `site.read`, `media.read` and `theme.read`. Never expose drafts here, except via a valid
 * signed preview token.
 *
 * Languages (decision 0015): the default language lives at `/<slug>`, every visible other language at
 * `/<code>/<slug>`. A page's slug in a language is its translated slug, or the default slug when it was not
 * translated. Hidden languages ("being prepared") are not public; preview links can show them.
 */

type Data = Record<string, unknown>
type Seo = { title?: string | null, description?: string | null, image?: { mediaId: string } | null, noindex?: boolean, canonical?: string | null }

/** Published pages and their slug and path in every public language. Item templates are not pages there. */
interface PathIndex {
  languages: Languages
  /** Item templates by collection (decision 0013). */
  templates: Map<string, ItemTemplate>
  pages: Map<string, { versionId: string, noindex: boolean, publishedAt: Date, updatedAt: Date, titles: Record<string, string>, slugs: Record<string, string> }>
  /** locale → slug → page id. */
  bySlug: Map<string, Map<string, string>>
}

async function pathIndex(db: DbOrTx, languages: Languages): Promise<PathIndex> {
  const published = await db
    .select({ id: pagesTable.id, publishedAt: pagesTable.publishedAt, versionId: pagesVersions.id, slug: pagesVersions.slug, title: pagesVersions.title, noindex: pagesVersions.seoNoindex, versionCreatedAt: pagesVersions.versionCreatedAt, templateFor: pagesVersions.templateFor })
    .from(pagesTable)
    .innerJoin(pagesVersions, eq(pagesTable.publishedVersionId, pagesVersions.id))
    .where(and(isNotNull(pagesTable.publishedVersionId), isNotNull(pagesVersions.slug)))
    // Two live pages with one slug are refused at publish; should old data hold two, the first published keeps it.
    .orderBy(asc(pagesTable.publishedAt), asc(pagesTable.id))
    .then(rows => rows.filter(row => !row.templateFor))
  const translated = published.length && languages.visible.length
    ? await db.select({ parentId: pagesVersionsLocales.parentId, locale: pagesVersionsLocales.locale, slug: pagesVersionsLocales.slug, title: pagesVersionsLocales.title })
        .from(pagesVersionsLocales)
        .where(and(inArray(pagesVersionsLocales.parentId, published.map(row => row.versionId)), inArray(pagesVersionsLocales.locale, languages.visible)))
    : []
  const byVersion = new Map<string, Record<string, { slug: string | null, title: string | null }>>()
  for (const row of translated) byVersion.set(row.parentId, { ...byVersion.get(row.parentId), [row.locale]: { slug: row.slug, title: row.title } })

  const index: PathIndex = { languages, templates: await itemTemplates(db, languages), pages: new Map(), bySlug: new Map() }
  for (const row of published) {
    const own = byVersion.get(row.versionId) ?? {}
    const slugs: Record<string, string> = { [languages.default]: row.slug ?? '' }
    const titles: Record<string, string> = { [languages.default]: row.title ?? '' }
    for (const code of languages.visible) {
      slugs[code] = own[code]?.slug || (row.slug ?? '')
      titles[code] = own[code]?.title || (row.title ?? '')
    }
    index.pages.set(row.id, { versionId: row.versionId, noindex: row.noindex ?? false, publishedAt: row.publishedAt ?? row.versionCreatedAt, updatedAt: row.versionCreatedAt, titles, slugs })
  }
  // Translated slugs claim their path first; a fallback slug that collides with one is left out in that language.
  for (const code of [languages.default, ...languages.visible]) {
    const map = new Map<string, string>()
    for (const [id, page] of index.pages) {
      if ((code === languages.default || byVersion.get(page.versionId)?.[code]?.slug) && !map.has(page.slugs[code]!)) map.set(page.slugs[code]!, id)
    }
    for (const [id, page] of index.pages) if (!map.has(page.slugs[code]!)) map.set(page.slugs[code]!, id)
    index.bySlug.set(code, map)
  }
  return index
}

/** The path of a page in a language, if it is public there. */
function pathIn(index: PathIndex, pageId: string, locale: string): string | undefined {
  const page = index.pages.get(pageId)
  if (!page) return undefined
  const slug = page.slugs[locale] ?? page.slugs[index.languages.default]!
  return index.bySlug.get(locale)?.get(slug) === pageId ? pathOf(index.languages, locale, slug) : undefined
}

/** A public language: the default when missing; NOT_FOUND for hidden or unknown codes. */
function publicLocale(languages: Languages, locale: string | undefined): string {
  if (!locale || locale === languages.default) return languages.default
  if (!languages.visible.includes(locale)) throw notFound(`The site has no language "${locale}"`)
  return locale
}

/** The public path of each page in a language, by id; pages that are not public there are left out. */
export async function publicPagePaths(db: DbOrTx, ids: string[], locale?: string): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const languages = languagesOf(await readSiteSettings(db))
  const index = await pathIndex(db, languages)
  const code = locale ?? languages.default
  return new Map(ids.flatMap((id) => {
    const path = pathIn(index, id, code)
    return path ? [[id, path] as const] : []
  }))
}

// ─── media ───────────────────────────────────────────────────────────────────────────────────────

// Public media and the language check live with media and settings; re-exported for the API's public routes.
export { getPublicMedia, publicLanguage }

// ─── site ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Settings, theme and the published layout (navigation, footer) in a language.
 * - Settings without `deployWebhookUrl`/`defaultSeo`, hidden languages left out. Permissions `site.read`,
 *   `theme.read`.
 * - `links`: every page link in navigation and footer → its path in that language; links to pages that are not
 *   public there are omitted (the site then hides the link).
 */
export async function getPublicSite(ctx: ServiceContext, locale?: string): Promise<PublicSiteData> {
  assertCan(ctx.actor, 'site.read')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  const code = publicLocale(languages, locale)
  const other = code === languages.default ? undefined : code
  const [theme, navigation, footer, index, visitorAccounts] = await Promise.all([
    getTheme(ctx),
    getPublishedLayout(ctx, 'navigation', other),
    getPublishedLayout(ctx, 'footer', other),
    pathIndex(ctx.db, languages),
    isVisitorAccountsOn(ctx.db)
  ])
  const clientCss = await readClientCss(ctx.db)
  // The web fonts' files, where the site loads them from (the build copies them into the site).
  const fontRows = theme.webFonts.length
    ? await ctx.db.select({ id: mediaTable.id, storageKey: mediaTable.storageKey, mime: mediaTable.mime }).from(mediaTable).where(inArray(mediaTable.id, theme.webFonts.map(font => font.mediaId)))
    : []
  const fontFaces = theme.webFonts.flatMap((font) => {
    const row = fontRows.find(candidate => candidate.id === font.mediaId && candidate.mime === 'font/woff2')
    return row ? [{ family: font.family, url: ctx.storage.url(row.storageKey), weight: font.weight, style: font.style }] : []
  })
  const { deployWebhookUrl: _webhook, defaultSeo: _seo, translations: _translations, ...rest } = settings
  return {
    locale: code,
    // The site name in this language (known issue 3.7).
    settings: { ...rest, siteName: settingsIn(settings, code).siteName, languages: { default: languages.default, others: settings.languages.others.filter(entry => entry.visible) } },
    theme,
    fontFaces,
    navigation,
    footer,
    links: await linksIn(ctx, index, [navigation, footer], code),
    plugins: pluginsOn(),
    consent: publicConsentCategories(code),
    contentSources: pluginContentSources('site'),
    clientCss,
    visitorAccounts,
    blockTemplates: publicBlockTemplates()
  }
}

/** The templates of blocks built from existing blocks whose plugin is on (decision 0040), by type, for the site. */
export function publicBlockTemplates(): Record<string, BlockTree> {
  return Object.fromEntries(listBlocks().filter(block => block.template && isAvailable(block.type)).map(block => [block.type, block.template as BlockTree]))
}

/** The public path of every entry linked from `values` (navigation, footer, a page's blocks), by the entry's id. */
async function linksIn(ctx: ServiceContext, index: PathIndex, values: unknown[], locale: string): Promise<Record<string, string>> {
  return Object.fromEntries(await entryPaths(ctx, index, values.flatMap(value => findEntryLinks(value)), locale))
}

/**
 * Paths of linked entries in a language, by id: pages by the path index, items through their collection's template
 * (decision 0013). Entries that are not public there are left out (the site renders the link as plain text).
 */
async function entryPaths(ctx: ServiceContext, index: PathIndex, links: readonly { collection: string, id: string }[], locale: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const other = locale === index.languages.default ? undefined : locale
  for (const link of links) {
    if (out.has(link.id)) continue
    if (link.collection === 'pages') {
      const path = pathIn(index, link.id, locale)
      if (path) out.set(link.id, path)
      continue
    }
    const template = index.templates.get(link.collection)
    if (!template) continue
    const entry = await getPublicEntry(ctx, link.collection, link.id, other ? { locale: other } : {}).catch(() => null)
    const slug = entry ? itemSlug(template, entry, locale) : null
    if (slug) out.set(link.id, pathOf(index.languages, locale, slug))
  }
  return out
}

// ─── pages ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Every public address in every public language (the address sources, `addresses.ts`), for the site's paths and
 * the sitemap. Permission `site.read`.
 */
export async function listPublicPages(ctx: ServiceContext): Promise<PublicPageSummary[]> {
  assertCan(ctx.actor, 'site.read')
  const addresses = await publicAddresses(ctx, languagesOf(await readSiteSettings(ctx.db)))
  return addresses.map(({ collection: _collection, ...page }) => page)
}

// Pages live at their slug (decision 0015); registered first, so a page wins an address an item also has.
registerAddressSource({
  name: 'pages',
  covers: collection => collection === 'pages',
  list: async (ctx, languages) => {
    const index = await pathIndex(ctx.db, languages)
    const out: PublicAddress[] = []
    for (const locale of [languages.default, ...languages.visible]) {
      for (const [id, page] of index.pages) {
        const path = pathIn(index, id, locale)
        if (path) out.push({ collection: 'pages', id, locale, slug: page.slugs[locale]!, path, title: page.titles[locale]!, noindex: page.noindex, publishedAt: toIso(page.publishedAt), updatedAt: toIso(page.updatedAt) })
      }
    }
    return out
  }
})

// Items live under their collection's published template (decision 0013): `/<item path>/<item slug>`.
registerAddressSource({
  name: 'items',
  covers: collection => !!getCollection(collection)?.itemPages,
  list: async (ctx, languages) => {
    const out: PublicAddress[] = []
    for (const template of (await itemTemplates(ctx.db, languages)).values()) {
      for (const locale of [languages.default, ...languages.visible]) {
        for (const entry of await allItems(ctx, template.collection, locale, languages)) {
          const slug = itemSlug(template, entry, locale)
          if (!slug) continue
          const seo = (entry.data.seo ?? {}) as Seo
          out.push({ collection: template.collection, id: entry.id, locale, slug, path: pathOf(languages, locale, slug), title: itemTitle(entry), noindex: !!seo.noindex, publishedAt: entry.publishedAt, updatedAt: entry.updatedAt })
        }
      }
    }
    return out
  }
})

// ─── item pages (decision 0013) ──────────────────────────────────────────────────────────────────

/** Every published item of a collection in a language (the read API's own listing, 100 at a time). */
async function allItems(ctx: ServiceContext, collection: string, locale: string, languages: Languages): Promise<PublicEntry[]> {
  const items: PublicEntry[] = []
  const other = locale === languages.default ? undefined : locale
  for (let page = 1; ; page++) {
    const batch = await listPublicEntries(ctx, collection, { perPage: 100, page, ...(other ? { locale: other } : {}) })
    items.push(...batch.items)
    if (items.length >= batch.total || !batch.items.length) return items
  }
}

/** An item's page slug in a language: `nieuws/<slug>`; null without a slug. */
function itemSlug(template: ItemTemplate, entry: PublicEntry, locale: string): string | null {
  const slugField = getCollection(template.collection)?.slugField
  const own = slugField ? entry.data[slugField] : null
  if (typeof own !== 'string' || !own) return null
  return `${template.bases[locale]}/${own}`
}

function itemTitle(entry: PublicEntry): string {
  const titleField = getCollection(entry.collection)?.titleField
  return String((titleField ? entry.data[titleField] : null) ?? '')
}

/** The item template whose path the slug is under, and the item's own slug. The longest path wins (`news/archive` before `news`). */
function templateFor(index: PathIndex, locale: string, slug: string): { template: ItemTemplate, own: string } | null {
  const templates = [...index.templates.values()].sort((a, b) => (b.bases[locale]?.length ?? 0) - (a.bases[locale]?.length ?? 0))
  for (const template of templates) {
    const base = `${template.bases[locale]}/`
    if (slug.startsWith(base) && slug.length > base.length) return { template, own: slug.slice(base.length) }
  }
  return null
}

/** The item a page is built for, as the site binds it (`PublicPage.item`). */
function asItem(entry: PublicEntry) {
  return { id: entry.id, collection: entry.collection, data: entry.data, media: entry.media, links: entry.links }
}

/**
 * A published page by its slug in a language (`""` = home), fully resolved for rendering. Permissions
 * `site.read`, `media.read`. NOT_FOUND when no published page has that slug there.
 */
export async function getPublicPage(ctx: ServiceContext, slug: string, locale?: string): Promise<PublicPage> {
  assertCan(ctx.actor, 'site.read')
  assertCan(ctx.actor, 'media.read')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  const code = publicLocale(languages, locale)
  const index = await pathIndex(ctx.db, languages)
  const id = index.bySlug.get(code)?.get(slug)
  const page = id ? index.pages.get(id) : undefined
  if (id && page) return resolvePage(ctx, settings, index, id, page.versionId, code, false)
  // An item page: `/<item path>/<item slug>` built from its collection's template.
  const found = templateFor(index, code, slug)
  if (!found) throw notFound('Page not found')
  const entry = await getPublicEntry(ctx, found.template.collection, found.own, code === languages.default ? {} : { locale: code })
  if (itemSlug(found.template, entry, code) !== slug) throw notFound('Page not found')
  return resolvePage(ctx, settings, index, found.template.pageId, found.template.versionId, code, false, entry)
}

/**
 * The shared resolution of `getPublicPage` and `getPreviewPage`: a page version in a language, with SEO defaults
 * applied, its media inlined and its page links as paths.
 */
async function resolvePage(ctx: ServiceContext, settings: SiteSettings, index: PathIndex, pageId: string, versionId: string, locale: string, preview: boolean, entry?: PublicEntry): Promise<PublicPage> {
  const version = await uncheckedEntries.getVersion(ctx, 'pages', pageId, versionId)
  const fields = getCollection('pages')!.fields
  const data: Data = locale === index.languages.default ? version.data : applyTranslation(fields, version.data, version.translations[locale]).data
  // An item page: the template's blocks show the item's fields; its SEO comes from the item.
  const item = entry ? asItem(entry) : undefined
  // Blocks of plugins that are off stay in the page but never reach the site (decision 0011).
  const visibleContent = withoutUnavailableBlocks((data.content ?? []) as BlockTree)
  const content = (item ? bindTemplate(visibleContent, item) : visibleContent) as BlockTree
  const seo = (item ? itemSeo(entry!) : data.seo ?? {}) as Seo
  const slug = item ? `${(index.templates.get(entry!.collection)?.bases[locale]) ?? ''}/${String(entry!.data[getCollection(entry!.collection)?.slugField ?? ''] ?? '')}` : (data.slug as string | null) ?? ''
  const path = item ? pathOf(index.languages, locale, slug) : pathIn(index, pageId, locale) ?? pathOf(index.languages, locale, slug)
  const imageId = seo.image?.mediaId ?? settings.defaultSeo.image?.mediaId ?? null
  const media = {
    ...item?.media,
    ...await publicMediaById(ctx, [...findMediaReferences(content).map(ref => ref.mediaId), ...(imageId ? [imageId] : [])], locale === index.languages.default ? undefined : locale)
  }
  const alternates: Record<string, string> = {}
  for (const code of [index.languages.default, ...index.languages.visible]) {
    const other = item ? await itemPathIn(ctx, index, entry!, code) : pathIn(index, pageId, code)
    if (other) alternates[code] = other
  }
  const title = item ? itemTitle(entry!) : (data.title as string | null) ?? ''
  const published = index.pages.get(pageId)
  return {
    id: pageId,
    locale,
    slug,
    path,
    alternates,
    title,
    seo: {
      // The page's language's template and description, else the default language's (known issue 3.7).
      title: settingsIn(settings, locale).titleTemplate.replace('%s', seo.title || title),
      description: seo.description || settingsIn(settings, locale).description,
      image: imageId ? media[imageId] ?? null : null,
      noindex: preview || !!seo.noindex,
      canonical: seo.canonical || `${settings.siteUrl}${path === '/' ? '' : path}`
    },
    content,
    media,
    links: { ...item?.links, ...await linksIn(ctx, index, [content], locale) },
    ...(item ? { item } : {}),
    // A draft in preview has no publication yet: its version's time stands in. Item pages: the item's.
    publishedAt: entry && !preview ? entry.publishedAt : published ? toIso(published.publishedAt) : version.createdAt,
    updatedAt: entry && !preview ? entry.updatedAt : published ? toIso(published.updatedAt) : version.createdAt
  }
}

/**
 * An item's SEO: its own `seo` group when it has one (title, description, image, noindex), else its title; the
 * description falls back to its first long text field (a post's summary), the image to its first image field.
 */
function itemSeo(entry: PublicEntry): Seo {
  const fields = getCollection(entry.collection)?.fields ?? []
  const own = (entry.data.seo ?? {}) as Seo
  const firstOf = (kind: string) => {
    const field = fields.find(candidate => candidate.kind === kind)
    return field ? entry.data[field.name] : undefined
  }
  const summary = firstOf('textarea')
  const image = firstOf('image') as { mediaId: string } | null | undefined
  return {
    title: own.title || itemTitle(entry),
    description: own.description || (typeof summary === 'string' ? summary : null),
    image: own.image ?? image ?? null,
    noindex: !!own.noindex
  }
}

/** An item's page path in another language, if it is public there. */
async function itemPathIn(ctx: ServiceContext, index: PathIndex, entry: PublicEntry, locale: string): Promise<string | undefined> {
  const template = index.templates.get(entry.collection)
  if (!template) return undefined
  try {
    const there = await getPublicEntry(ctx, entry.collection, entry.id, locale === index.languages.default ? {} : { locale })
    const slug = itemSlug(template, there, locale)
    return slug && !index.bySlug.get(locale)?.has(slug) ? pathOf(index.languages, locale, slug) : undefined
  } catch {
    return undefined
  }
}

// ─── preview ─────────────────────────────────────────────────────────────────────────────────────

/**
 * A draft for the site's /preview route.
 * - `verifyPreviewToken(secret, token)`; `null` → UNAUTHORIZED "Preview link expired".
 * - The page version named in the token (NOT_FOUND when the page or version is gone), resolved like
 *   `getPublicPage` in the token's language (hidden languages too), with `seo.noindex` forced on.
 */
export async function getPreviewPage(ctx: ServiceContext, token: string, secret: string): Promise<PublicPage> {
  assertCan(ctx.actor, 'site.read')
  const payload = verifyPreviewToken(secret, token)
  if (!payload) throw unauthorized('Preview link expired')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  // Preview may show a hidden language: add it to this index only.
  const locale = payload.locale ?? languages.default
  const withPreviewed = locale === languages.default || languages.visible.includes(locale) ? languages : { ...languages, visible: [...languages.visible, locale] }
  const index = await pathIndex(ctx.db, withPreviewed)
  // An item template shows its newest published item (or none: bindings stay empty).
  const version = await uncheckedEntries.getVersion(ctx, 'pages', payload.pageId, payload.versionId)
  const collection = typeof version.data.templateFor === 'string' ? version.data.templateFor : null
  if (collection) {
    const sample = await listPublicEntries(ctx, collection, { perPage: 1, page: 1, ...(locale === languages.default ? {} : { locale }) }).catch(() => null)
    const entry: PublicEntry = sample?.items[0] ?? { id: payload.pageId, collection, data: {}, media: {}, links: {}, publishedAt: version.createdAt, updatedAt: version.createdAt }
    return resolvePage(ctx, settings, index, payload.pageId, payload.versionId, locale, true, entry)
  }
  return resolvePage(ctx, settings, index, payload.pageId, payload.versionId, locale, true)
}

/**
 * A preview link for the admin's "Preview" button.
 * - Permission: `site.read` and `collections.pages.read`: the link shows the page's draft. NOT_FOUND for an unknown
 *   page or a version of another page.
 * - Version: `versionId`, or the page's latest version (VALIDATION "Save a draft first" when none).
 * - `locale`: one of the site's languages (VALIDATION otherwise); the default when missing.
 * - url = `${previewUrl}/preview?token=…` (decision 0047); CONFLICT without a Preview address. No audit entry.
 */
export async function createPreviewLink(ctx: ServiceContext, pageId: string, versionId: string | undefined, secret: string, locale?: string): Promise<PreviewLink> {
  assertCan(ctx.actor, 'site.read')
  assertCan(ctx.actor, 'collections.pages.read')
  const settings = await readSiteSettings(ctx.db)
  if (!settings.previewUrl) throw conflict('There is no Preview address: set it in Settings to see a live preview')
  if (locale && locale !== settings.languages.default && !settings.languages.others.some(other => other.code === locale)) {
    throw validation('Invalid input', [{ path: 'locale', message: `"${locale}" is not one of the site's languages` }])
  }
  const page = await uncheckedEntries.get(ctx, 'pages', pageId)
  const version = versionId ?? page.meta.latestVersionId
  if (!version) throw validation('Save a draft first', [])
  // Throws NOT_FOUND for a version of another page.
  await uncheckedEntries.getVersion(ctx, 'pages', page.id, version)
  const { token, expiresAt } = signPreviewToken(secret, { pageId: page.id, versionId: version, ...(locale && locale !== settings.languages.default ? { locale } : {}) })
  return { token, url: `${settings.previewUrl}/preview?token=${encodeURIComponent(token)}`, expiresAt: expiresAt.toISOString() }
}

/**
 * A preview link to the home page in `locale`, for the header and footer editors' live preview (decision 0008).
 * NOT_FOUND when there is no home page yet. Permission: `site.read`, `collections.pages.read`.
 */
export async function createLayoutPreviewLink(ctx: ServiceContext, secret: string, locale?: string): Promise<PreviewLink> {
  assertCan(ctx.actor, 'site.read')
  const [home] = await ctx.db.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.slug, '')).limit(1)
  if (!home) throw notFound('There is no home page yet to show the header and footer on')
  return createPreviewLink(ctx, home.id, undefined, secret, locale)
}

/**
 * A preview link for the theme editor: the home page (or else the most recently changed page) as it is now, in
 * the default language. Permissions `theme.read`, `site.read`, `collections.pages.read`. NOT_FOUND when the site has
 * no pages yet.
 */
export async function createThemePreviewLink(ctx: ServiceContext, secret: string): Promise<PreviewLink> {
  assertCan(ctx.actor, 'theme.read')
  assertCan(ctx.actor, 'site.read')
  const [home] = await ctx.db.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.slug, '')).limit(1)
  const [latest] = home ? [home] : await ctx.db.select({ id: pagesTable.id }).from(pagesTable).orderBy(desc(pagesTable.updatedAt)).limit(1)
  if (!latest) throw notFound('Create a page first to preview the theme')
  return createPreviewLink(ctx, latest.id, undefined, secret)
}

// Entries link to what has an address, and their public reads resolve those links to paths here (decision 0048:
// publishing registers, entries asks).
setEntryLinks({
  linkable: hasAddresses,
  paths: async (ctx, links, locale) => {
    if (!links.length) return new Map()
    const languages = languagesOf(await readSiteSettings(ctx.db))
    return entryPaths(ctx, await pathIndex(ctx.db, languages), links, locale ?? languages.default)
  }
})
