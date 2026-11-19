import { pageInteractionNodes, readPageInteractions } from '@shadestack/interactions'
import { pageSources, resolvePage, sourceItemValue, sourceKey, type PageMedia, type PublishedPage, type PublishedPart, type RenderInput, type RenderIssue, type RenderResult } from '@shadestack/render'
import type { DataItem, PublishedSiteData } from '@shadestack/core/schema'
import { ShadeApiError, type ShadeClient } from '@shadestack/core/sdk'
import type { SiteReads } from './pages.ts'

export { createSiteClient, findPage, shadeFromEnv, slugOfSegments, type SiteClient, type SiteClientOptions, type SiteData, type SiteReads } from './pages.ts'
// The site's page shapes (the website plugin's read models) and the theme as CSS, as `@shadestack/render` gives them.
export { fontFacesCss, hasMainHeading, themeToCss, type FontFace, type PageMedia, type PublishedComponent, type PublishedLayout, type PublishedPage, type PublishedPart, type PublishedSeo, type PublishedTheme } from '@shadestack/render'

export { accountSessionUrl, visitorProjection, VISITOR_FIELDS, type AccountApi } from './visitor.ts'
export { answerServerIsland, deferServerIslands, ISLAND_SECRET_ENV, islandSecret, serverIslandRoute, type IslandEnv, type ServerIslandRouteOptions, type ServerIslandRouteSettings } from './islands.ts'
/** A site with dark colours (`theme.darkColors`) puts it first in its `<head>`, as an inline script: the visitor's chosen mode before the page draws. */
export { MODE_SCRIPT, startingMode } from '@shadestack/render'

/*
 * A published page as `resolvePage` (`@shadestack/render`) takes it (review rendering 1): its components, the items of
 * the data sources its loops name, its media and links, its local styles' and interactions' markers, the site and the
 * page in each language. The same for every framework's site, and on the server only: SHADE's own Astro site renders
 * with it, and so can a Next, Nuxt or SvelteKit one. `renderPublishedPage` fetches what it needs and resolves;
 * `renderInputFor` is the input alone, for a site that fetched the data itself.
 */

/** A plain value the renderer reads: what the content API's JSON holds. */
type PlainValue = NonNullable<RenderInput['entry']>[string]
type Components = NonNullable<RenderInput['components']>

/** A media library item as the renderer reads it (`MediaFile`): its address, size, alt text and other formats. */
export function mediaFile(media: PageMedia) {
  return {
    url: media.url,
    width: media.width,
    height: media.height,
    alt: media.alt,
    type: media.mime,
    variants: media.variants.map(variant => ({ url: variant.url, width: variant.width, type: `image/${variant.format}` }))
  }
}

/**
 * The library components a page uses (editor plan C5) as the renderer takes them: each with its own tree id
 * (`component-<name>`), which its local styles are keyed by.
 */
export function pageComponents(page: Pick<PublishedPage, 'components'>): Components {
  return Object.fromEntries(Object.entries(page.components).map(([name, component]) => [name, {
    tree: component.tree,
    interface: component.interface as never,
    defaults: component.defaults as never,
    variants: component.variants as never,
    ...(component.defaultVariant ? { defaultVariant: component.defaultVariant } : {}),
    treeId: `component-${name}`
  }]))
}

/** A language's name in itself ("Nederlands", "English"), or its code where the runtime doesn't know it. */
function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

/** What bindings read as `page.languages`: the page in each language it has an address in, the default first. */
export function pageLanguages(page: Pick<PublishedPage, 'alternates' | 'locale'>): { code: string, name: string, url: string, current: boolean }[] {
  return Object.entries(page.alternates).map(([code, url]) => ({ code, name: languageName(code), url, current: code === page.locale }))
}

/**
 * The nodes a published page's interactions start from or animate (`PublishedPage['interactions']`, editor plan C7),
 * by tree id, then node id: `resolvePage`'s `interactionNodes`. None for a page without any, or a copy that doesn't
 * read as interactions (the renderers then start none either). Not `@shadestack/interactions`' `pageInteractionNodes`,
 * which takes interactions already read.
 */
export function nodesWithInteractions(published: unknown): Record<string, Record<string, true>> {
  if (!published) return {}
  try {
    return pageInteractionNodes(readPageInteractions(published))
  } catch {
    return {}
  }
}

/**
 * The interactions of a page and of the header and footer around it, as one (a page has one interactions script):
 * each one's list, an interaction that two of them carry (a component's, used in both) once. Null for none, or for a
 * copy that isn't interactions.
 */
export function mergeInteractions(...given: unknown[]): unknown {
  const seen = new Set<string>()
  const interactions: unknown[] = []
  let version: unknown = null
  for (const one of given) {
    const list = (one as { version?: unknown, interactions?: unknown } | null)?.interactions
    if (!Array.isArray(list)) continue
    version ??= (one as { version: unknown }).version
    for (const interaction of list as { tree?: unknown, id?: unknown }[]) {
      const key = JSON.stringify([interaction?.tree, interaction?.id])
      if (seen.has(key)) continue
      seen.add(key)
      interactions.push(interaction)
    }
  }
  return interactions.length ? { version, interactions } : null
}

export interface PageRenderOptions {
  /** A tree to render instead of the page's own: the editor's unsaved one on the canvas. */
  tree?: unknown
  /** Marks every element with its node and local style key, for the editor's canvas (decision 0021). */
  edit?: boolean
  /**
   * For a page built ahead of time: its per-visitor parts (server islands) are left to render per request, for
   * whoever asks (Astro's `server:defer`; elsewhere seal the result with `deferServerIslands` for the site's island
   * route); otherwise they render for nobody.
   */
  deferIslands?: boolean
  /**
   * Whether a data source that could not be read (SHADE failing, away or refusing the token) fails the render: on
   * by default, so a build never ships empty lists. Off (a preview, a server that keeps going), the source gives none
   * and the result says so (an issue `data`). A source that is gone (404) gives none either way.
   */
  strict?: boolean
}

/**
 * What `resolvePage` takes for `page`, from the data already fetched: the site, and the items of each data source its
 * tree loops over by `sourceKey` (`pageSources` names them; one that is gone gives none).
 */
export function renderInputFor(page: PublishedPage, data: { site: PublishedSiteData, sources: ReadonlyMap<string, DataItem[]> }, options: PageRenderOptions = {}): RenderInput {
  const tree = options.tree ?? page.tree
  const components = pageComponents(page)
  // On the canvas, a component or a header or footer previewed alone: its tree is keyed by its own tree id.
  const treeId = page.part ?? (page.component ? `component-${page.component.name}` : page.id)
  const items = [...data.sources.values()].flat()
  const media = Object.assign({}, ...items.map(item => item.media), page.media) as Record<string, PageMedia>
  const links = Object.assign({}, ...items.map(item => item.links), page.links) as Record<string, string>
  const settings = data.site.settings
  return {
    tree,
    treeId,
    components,
    ...(page.component ? { component: { name: page.component.name, props: page.component.props as Record<string, PlainValue> } } : {}),
    // The nodes with local styles get their `data-shade-style` key for the compiled CSS (decision 0015), the
    // components' by their own tree ids.
    localStyles: {
      [treeId]: Object.fromEntries(page.localStyles.map(nodeId => [nodeId, true])),
      ...Object.fromEntries(Object.entries(page.components).map(([name, component]) => [`component-${name}`, Object.fromEntries(component.localStyles.map(nodeId => [nodeId, true]))]))
    },
    // The nodes its interactions start from or animate (editor plan C7), as its last publish kept them; on the canvas
    // edit mode marks every element, for the editor's previews.
    interactionNodes: nodesWithInteractions(page.interactions),
    entry: page.entry as Record<string, PlainValue>,
    site: { name: settings.siteName, url: settings.siteUrl },
    // The consent categories of the plugins that are on: an embed (`shade:embed`) names one (decision 0018 point 6).
    consent: data.site.consent,
    // The words SHADE's widgets say of their own, in the page's language (batch ES2b).
    words: data.site.words,
    // The page's id, which a route call may send (batch E3c), and the page in each language (editor plan C5c), for a
    // language switcher.
    page: { id: page.id, languages: pageLanguages(page) },
    sources: source => data.sources.get(sourceKey(source))?.map(item => sourceItemValue(item) as PlainValue),
    locale: page.locale,
    defaultLocale: settings.languages.default,
    timeZone: settings.timeZone,
    media: (id) => {
      const found = Object.hasOwn(media, id) ? media[id] : undefined
      return found ? mediaFile(found) : undefined
    },
    links: link => Object.hasOwn(links, link.id) ? links[link.id] + (link.anchor ? `#${link.anchor}` : '') : undefined,
    ...(options.edit ? { edit: true } : {}),
    ...(options.deferIslands ? { serverIslands: 'defer' as const } : {})
  }
}

/** What renders a page: the read client, and the site data where the caller keeps it (else read from the client). */
export interface PageRenderContext {
  client: Pick<ShadeClient, 'data' | 'site'>
  site?: (locale: string) => Promise<PublishedSiteData>
}

/**
 * The address of the page being rendered, as its links are: its own path, or for a header or footer rendered for a
 * site's own page (`Layout`, which may carry none) its address in its language. Undefined when neither is known.
 */
export function pageAddress(page: Pick<PublishedPage, 'locale' | 'alternates'> & { path?: string | undefined }): string | undefined {
  return page.path || (Object.hasOwn(page.alternates, page.locale) ? page.alternates[page.locale] : undefined)
}

/**
 * `page` resolved in its language: the site and the items of the data sources its tree (and the components it uses)
 * loops over are fetched first, since rendering is synchronous; a source that could not be read fails the render
 * (`strict`), and one that is gone gives none. Each source
 * is asked with the page's address too (`pageAddress`), so a menu marks the current page on every page of a static
 * build.
 */
export async function renderPublishedPage(page: PublishedPage, context: PageRenderContext, options: PageRenderOptions = {}): Promise<{ site: PublishedSiteData, result: RenderResult }> {
  const tree = options.tree ?? page.tree
  const address = pageAddress(page)
  const sources = new Map<string, DataItem[]>()
  const unread: RenderIssue[] = []
  const [site] = await Promise.all([
    (context.site ?? (locale => context.client.site(locale)))(page.locale),
    Promise.all(pageSources(tree, pageComponents(page)).map(async (source) => {
      try {
        sources.set(sourceKey(source), (await context.client.data(source.source, source.parameters ?? {}, page.locale, address)).items)
      } catch (error) {
        const gone = error instanceof ShadeApiError && error.isNotFound
        if (!gone && options.strict !== false) throw error
        sources.set(sourceKey(source), [])
        if (!gone) unread.push({ code: 'data', place: 'source', reason: `${source.source} could not be read (${error instanceof ShadeApiError ? error.status : 'no answer'})` })
      }
    }))
  ])
  const result = resolvePage(renderInputFor(page, { site, sources }, options))
  // The result itself, never a copy: its deferred islands' payloads are read from this object (`serverIslandPayload`).
  result.issues.unshift(...unread)
  return { site, result }
}

/**
 * What a header and footer are rendered with (the site's header and footer as trees): a page's own (`PublishedPage`
 * carries them), or the defaults for a site's own pages (`defaultLayout`). Its components, media and links are theirs
 * too; `alternates` gives the language switcher its addresses.
 */
export type Layout = Pick<PublishedPage, 'id' | 'locale' | 'components' | 'media' | 'links' | 'entry' | 'alternates'> & {
  /** The page's own address, when the layout is a page's (`PublishedPage` carries it). */
  path?: string | undefined
  header?: PublishedPart | null | undefined
  footer?: PublishedPart | null | undefined
}

/** The default header and footer in a language, for a site's own pages; none when the website plugin gives none. */
export async function defaultLayout(client: Pick<SiteReads, 'layout'>, locale: string, alternates: Record<string, string> = {}): Promise<Layout> {
  const layout = await client.layout(locale).catch(() => null)
  return { id: '', locale, entry: {}, alternates, components: layout?.components ?? {}, media: layout?.media ?? {}, links: layout?.links ?? {}, header: layout?.header ?? null, footer: layout?.footer ?? null }
}

/**
 * A header or footer resolved as the page around it is, under its own tree id (`part-<id>`) with its local styles,
 * or null for none, with its interactions (for `mergeInteractions`).
 */
export async function renderPublishedPart(part: PublishedPart | null | undefined, layout: Layout, context: PageRenderContext, options: Pick<PageRenderOptions, 'deferIslands' | 'strict'> = {}): Promise<{ result: RenderResult, interactions: unknown } | null> {
  if (!part) return null
  const { result } = await renderPublishedPage({ ...layout, tree: part.tree, part: part.id, localStyles: part.localStyles, interactions: part.interactions } as PublishedPage, context, options)
  return { result, interactions: part.interactions }
}
