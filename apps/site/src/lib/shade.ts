import '../plugins'
import { SHADE_API_TOKEN, SHADE_API_URL } from 'astro:env/server'
import type { RenderContext } from '@shadecms/shade/blocks'
import { toPublicForm, type BlockNode, type DataResult, type FormData, type PublicForm, type PublicPage, type PublicSiteData } from '@shadecms/shade/schema'
import { createShadeClient, ShadeApiError } from '@shadecms/shade/sdk'
import { dataBlocksIn } from './data-blocks'
import { siteUrlMismatch } from './site-url'

export const shade = createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })

const sites = new Map<string, Promise<PublicSiteData>>()

/**
 * Site data (settings, theme, navigation, footer) in a language, fetched once per build and language. A language
 * the site does not show (a hidden one in preview) gets the default language's.
 */
export function getSiteData(locale?: string): Promise<PublicSiteData> {
  const key = locale ?? ''
  if (!sites.has(key)) {
    sites.set(key, shade.site(locale).then((site) => {
      // Once per build: the two places the site's address comes from should agree.
      const warning = !key ? siteUrlMismatch(import.meta.env.SITE, site.settings.siteUrl) : null
      if (warning) console.warn(`[site] ${warning}`)
      return site
    }, (error: unknown) => {
      if (locale && error instanceof ShadeApiError && error.status === 404) return getSiteData()
      throw error
    }))
  }
  return sites.get(key)!
}

/**
 * Items of every data block (List, Cards) in a block tree, by block id (decision 0013), in the page's language. A
 * source that is gone (a switched-off plugin) shows no items; other errors fail the build.
 */
export async function resolveData(blocks: readonly BlockNode[], locale?: string): Promise<Record<string, DataResult>> {
  const entries = await Promise.all(dataBlocksIn(blocks).map(async (node) => {
    try {
      return [node.id, await shade.data(node.props.source as string, (node.props.parameters ?? {}) as Record<string, unknown>, locale)] as const
    } catch (error) {
      if (error instanceof ShadeApiError && error.status === 404) return [node.id, { items: [], fields: [] }] as const
      throw error
    }
  }))
  return Object.fromEntries(entries)
}

/**
 * The forms of every Form block in a block tree, by form id, in the page's language (decision 0012). A form that
 * is not published (anymore) is left out: its block renders nothing.
 */
export async function resolveForms(blocks: readonly BlockNode[], locale?: string): Promise<Record<string, PublicForm>> {
  const ids = new Set<string>()
  const visit = (nodes: readonly BlockNode[]) => nodes.forEach((node) => {
    if (node.type === 'form' && typeof node.props.form === 'string') ids.add(node.props.form)
    if (node.children) visit(node.children)
  })
  visit(blocks)
  const entries = await Promise.all([...ids].map(async (id) => {
    try {
      const entry = await shade.collection<FormData>('forms').get(id, locale)
      return [[id, toPublicForm(entry.id, entry.data)] as const]
    } catch (error) {
      if (error instanceof ShadeApiError && error.status === 404) return []
      throw error
    }
  }))
  return Object.fromEntries(entries.flat())
}

/** Render context for BlockRenderer: page media, page + global links, the items of its data blocks. */
export function renderContext(page: PublicPage, site: PublicSiteData, preview = false, data: Record<string, DataResult> = {}, forms: Record<string, PublicForm> = {}): RenderContext {
  return {
    forms,
    media: page.media,
    links: { ...site.links, ...page.links },
    preview,
    data,
    pageId: page.id,
    locale: page.locale,
    alternates: page.alternates,
    visitorAccounts: site.visitorAccounts,
    blockTemplates: site.blockTemplates,
    accountPath: page.locale === site.settings.languages.default ? '/account' : `/${page.locale}/account`
  }
}

/**
 * The not-found page's entries in every language: the published page whose default-language slug is `404`, found by
 * its id, so a translated slug (`/en/not-found`) still counts as the not-found page (known issue 3.7).
 */
export async function notFoundPages(): Promise<Awaited<ReturnType<typeof shade.pages>>> {
  const [pages, site] = await Promise.all([shade.pages(), getSiteData()])
  const id = pages.find(page => page.slug === '404' && page.locale === site.settings.languages.default)?.id
  return id ? pages.filter(page => page.id === id) : []
}
