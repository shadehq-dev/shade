import '../plugins'
import { SHADE_API_TOKEN, SHADE_API_URL } from 'astro:env/server'
import { getBlock, isDataBlock, type RenderContext } from '@shadecms/shade/blocks'
import type { BlockNode, DataResult, PublicPage, PublicSiteData } from '@shadecms/shade/schema'
import { createShadeClient, ShadeApiError } from '@shadecms/shade/sdk'

export const shade = createShadeClient({ baseUrl: SHADE_API_URL, token: SHADE_API_TOKEN })

const sites = new Map<string, Promise<PublicSiteData>>()

/**
 * Site data (settings, theme, navigation, footer) in a language, fetched once per build and language. A language
 * the site does not show (a hidden one in preview) gets the default language's.
 */
export function getSiteData(locale?: string): Promise<PublicSiteData> {
  const key = locale ?? ''
  if (!sites.has(key)) {
    sites.set(key, shade.site(locale).catch((error: unknown) => {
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
  const lists: BlockNode[] = []
  const visit = (nodes: readonly BlockNode[]) => nodes.forEach((node) => {
    const definition = getBlock(node.type)
    if (definition && isDataBlock(definition) && typeof node.props.source === 'string' && node.props.source) lists.push(node)
    else if (node.children) visit(node.children)
  })
  visit(blocks)
  const entries = await Promise.all(lists.map(async (node) => {
    try {
      return [node.id, await shade.data(node.props.source as string, (node.props.parameters ?? {}) as Record<string, unknown>, locale)] as const
    } catch (error) {
      if (error instanceof ShadeApiError && error.status === 404) return [node.id, { items: [], fields: [] }] as const
      throw error
    }
  }))
  return Object.fromEntries(entries)
}

/** Render context for BlockRenderer: page media, page + global links, the items of its data blocks. */
export function renderContext(page: PublicPage, site: PublicSiteData, preview = false, data: Record<string, DataResult> = {}): RenderContext {
  return {
    media: page.media,
    links: { ...site.links, ...page.links },
    preview,
    data,
    pageId: page.id,
    locale: page.locale
  }
}
