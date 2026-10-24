import type { BlockTree } from '../../../blocks'
import { listBlocks } from '../../../blocks'
import type { ServiceContext } from '../../../kernel/context'
import { notFound } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { isAvailable } from '../../../kernel/plugins/switch'
import { pluginContentSources, pluginsOn } from '../../../kernel/plugins/loader'
import { capabilityStatus } from '../../capabilities/server'
import { settingsIn } from '../../settings/shared'
import { publicLanguage, readSiteSettings } from '../../settings/server'
import { getPublicMedia } from '../../media/server'
import { languagesOf, type PublishedLanguages } from '../../paths/server'
import { publicConsentCategories } from '../../consent/server/consent'
import { PublishedSiteData } from '../shared/public'
import { matchPluginRead, pluginSiteParts, runAsReader } from './read-api'

/*
 * Core's read models for the public API (the site build and /preview): the site data, media, and what plugins add
 * through the read API's manifest part (decision 0013: the website plugin's pages, layout, theme and redirects). Callers are API
 * tokens with the `read` scope, whose user needs `content.read` and `media.read`. Never expose drafts here.
 *
 * Languages (decision 0005): the default language lives at `/<slug>`, every visible other language at `/<code>/<slug>`.
 * Hidden languages ("being prepared") are not public.
 */

// Public media and the language check live with media and settings; re-exported for the API's public routes.
export { getPublicMedia, publicLanguage }

/** A public language: the default when missing; NOT_FOUND for hidden or unknown codes. */
function publicLocale(languages: PublishedLanguages, locale: string | undefined): string {
  if (!locale || locale === languages.default) return languages.default
  if (!languages.visible.includes(locale)) throw notFound(`The site has no language "${locale}"`)
  return locale
}

/**
 * The site data in a language: settings (without the SEO defaults and translations, hidden languages left out), the
 * plugins that are on, consent, outside sources, user accounts, blocks built from blocks; and the parts plugins
 * that are on give (`read.site`: the website plugin's navigation, footer, theme, page links and custom CSS). Permission
 * `content.read`.
 */
export async function getPublicSite(ctx: ServiceContext, locale?: string): Promise<PublishedSiteData> {
  assertCan(ctx.actor, 'content.read')
  const settings = await readSiteSettings(ctx.db)
  const languages = languagesOf(settings)
  const code = publicLocale(languages, locale)
  const [visitorAccounts, parts] = await Promise.all([
    capabilityStatus(ctx.db, 'user-accounts').then(status => status.enabled),
    pluginSiteParts(ctx, code)
  ])
  const { defaultSeo: _seo, translations: _translations, ...rest } = settings
  // The shapes SHADE's renderers read are checked (with their defaults); a plugin's other keys pass as it gave them.
  return { ...parts, ...PublishedSiteData.parse({
    ...parts,
    locale: code,
    // The site name in this language (known issue 3.7).
    settings: { ...rest, siteName: settingsIn(settings, code).siteName, languages: { default: languages.default, others: settings.languages.others.filter(entry => entry.visible) } },
    plugins: pluginsOn(),
    consent: publicConsentCategories(code),
    contentSources: pluginContentSources('site'),
    visitorAccounts,
    blockTemplates: publicBlockTemplates()
  }) }
}

/** The templates of blocks built from existing blocks whose plugin is on (decision 0007), by type, for the site. */
export function publicBlockTemplates(): Record<string, BlockTree> {
  return Object.fromEntries(listBlocks().filter(block => block.template && isAvailable(block.type)).map(block => [block.type, block.template as BlockTree]))
}

/**
 * What a plugin's read model at `path` (under `/api/v1/content`) gives for `query`, for code that reads it in the
 * API's process (an untrusted plugin's `content.pages`, tests): as the read API would answer it, JSON or a `Response` of
 * the plugin's own. NOT_FOUND when no plugin that is on serves it. Permission: `content.read`, as for the read API.
 */
export async function readPluginModel(ctx: ServiceContext, path: string, query: Record<string, string | string[]> = {}, options: { publishedOnly?: boolean } = {}): Promise<unknown> {
  assertCan(ctx.actor, 'content.read')
  const match = matchPluginRead(path)
  if (!match) throw notFound(`Nothing serves /api/v1/content${path}`)
  return runAsReader(ctx, match.plugin, reader => match.route.handler(reader, { params: match.params, query }), options)
}
