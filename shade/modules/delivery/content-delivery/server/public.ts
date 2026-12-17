import type { ServiceContext } from '../../../../kernel/context.ts'
import { notFound } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { modulesOn } from '../../../../kernel/modules/loader.ts'
import { moduleContentSources } from '../../../content/entries/server/index.ts'
import { providerStatus } from '../../../../kernel/providers/index.ts'
import { createRegistry } from '../../../../kernel/registry.ts'
import { settingsIn } from '../../../settings/settings/shared/index.ts'
import { publicLanguage, readSiteSettings } from '../../../settings/settings/server/index.ts'
import { getPublicMedia } from '../../../media/media/server/index.ts'
import { languagesOf, type PublishedLanguages } from '../../../content/paths/server/index.ts'
import { coreCatalogue, messagesFrom } from '../../../../kernel/messages.ts'
import { PublishedSiteData, PublishedSiteWords } from '../shared/public.ts'
import { matchModuleRead, moduleSiteParts, runAsReader } from './read-api.ts'
import { db } from './data.ts'

/*
 * Core's read models for the public API (the site build and /preview): the site data, media, and what modules add
 * through the read API's manifest part (decision 0012: the website module's pages, layout, theme and redirects). Callers are API
 * tokens with the `read` scope, whose user needs `content.read` and `media.read`. Never expose drafts here.
 *
 * Languages (decision 0008): the default language lives at `/<slug>`, every visible other language at `/<code>/<slug>`.
 * Hidden languages ("being prepared") are not public.
 */

// Public media and the language check live with media and settings; re-exported for the API's public routes.
export { getPublicMedia, publicLanguage }

/**
 * What a switched-on module adds to the public site data (RS9e): consent registers its categories and banner
 * configuration here, so delivery imports no switched module. Each contribution's keys are the site data's own.
 */
export interface SiteDataPart {
  siteData: (ctx: ServiceContext, code: string, siteDefault: string) => Promise<Record<string, unknown>>
}
const SITE_DATA = createRegistry<SiteDataPart>('site data part', 'refuse')

/** Registers what `name` adds to the public site data (a switched module's part, at load: consent's). */
export function registerSiteData(name: string, part: SiteDataPart): void {
  SITE_DATA.register(name, part)
}

/** A public language: the default when missing; NOT_FOUND for hidden or unknown codes. */
function publicLocale(languages: PublishedLanguages, locale: string | undefined): string {
  if (!locale || locale === languages.default) return languages.default
  if (!languages.visible.includes(locale)) throw notFound(`The site has no language "${locale}"`)
  return locale
}

/**
 * The words the frontend packages show, in `language` (batch ES2b): core's texts under `site.` (`shade/locales`), each
 * from the first of the page's language, its primary, the site's default and English that has it, as ES2's emails are.
 * A language file that leaves a word out falls back word by word; a word no file has fails here, not on a page.
 */
export function siteWords(language: string, siteDefault: string): PublishedSiteWords {
  const catalogue = coreCatalogue()
  const messages = messagesFrom(catalogue, language, siteDefault, 'core')
  const keys = new Set(Object.values(catalogue).flatMap(texts => Object.keys(texts)).filter(key => key.startsWith('site.')))
  const words: Record<string, unknown> = {}
  for (const key of keys) {
    const path = key.split('.').slice(1)
    let at = words
    for (const part of path.slice(0, -1)) at = (at[part] ??= {}) as Record<string, unknown>
    at[path.at(-1)!] = messages.t(key)
  }
  return PublishedSiteWords.parse(words)
}

/**
 * The site data in a language: settings (without the SEO defaults and translations, hidden languages left out), the
 * modules that are on, consent, outside sources, accounts; and the parts modules
 * that are on give (`read.site`: the website module's navigation, footer, theme, page links and custom CSS). Permission
 * `content.read`.
 */
export async function getPublicSite(ctx: ServiceContext, locale?: string): Promise<PublishedSiteData> {
  assertCan(ctx.actor, 'content.read')
  const settings = await readSiteSettings(ctx)
  const languages = languagesOf(settings)
  const code = publicLocale(languages, locale)
  const [visitorAccounts, parts, contributions] = await Promise.all([
    providerStatus(db(ctx), 'accounts').then(status => status.enabled),
    moduleSiteParts(ctx, code),
    Promise.all([...SITE_DATA.values()].map(part => part.siteData(ctx, code, languages.default)))
  ])
  const added: Record<string, unknown> = {}
  for (const contribution of contributions) Object.assign(added, contribution)
  const { defaultSeo: _seo, translations: _translations, ...rest } = settings
  // The shapes SHADE's renderers read are checked (with their defaults); a module's other keys pass as it gave them.
  return { ...parts, ...PublishedSiteData.parse({
    ...parts,
    locale: code,
    words: siteWords(code, languages.default),
    // The site name in this language (known issue 3.7).
    settings: { ...rest, siteName: settingsIn(settings, code).siteName, languages: { default: languages.default, others: settings.languages.others.filter(entry => entry.visible) } },
    modules: modulesOn(),
    ...added,
    contentSources: moduleContentSources('site'),
    visitorAccounts
  }) }
}

/**
 * What a module's read model at `path` (under `/api/v1/content`) gives for `query`, for code that reads it in the
 * API's process (an untrusted module's `content.pages`, tests): as the read API would answer it, JSON or a `Response` of
 * the module's own. NOT_FOUND when no module that is on serves it. Permission: `content.read`, as for the read API.
 */
export async function readModuleModel(ctx: ServiceContext, path: string, query: Record<string, string | string[]> = {}, options: { publishedOnly?: boolean } = {}): Promise<unknown> {
  assertCan(ctx.actor, 'content.read')
  const match = matchModuleRead(path)
  if (!match) throw notFound(`Nothing serves /api/v1/content${path}`)
  return runAsReader(ctx, match.plugin, reader => match.route.handler(reader, { params: match.params, query }), options)
}
