import { createElement, Fragment, type ReactNode } from 'react'
import type { HeadData, RenderResult } from '@shadecms/render'
import { ShadeClientIsland, ShadeWidgets } from './island'
import { renderNodes } from './nodes'

/**
 * A page of the new website editor (decision 0063): the resolved tree of `resolvePage` (`@shadecms/render`) as React
 * elements, in a server component. Client islands hydrate as client components; server islands render inline, with
 * the visitor the page passed to `resolvePage` (resolve on a dynamic route, with the visitor's projection, for pages
 * that have them). Link `@shadecms/render/render.css` and the site's compiled styles once in the root layout.
 */
export function ShadeTree({ result }: { result: Pick<RenderResult, 'nodes'> }): ReactNode {
  return createElement(Fragment, null, renderNodes(result.nodes, ShadeClientIsland), createElement(ShadeWidgets))
}

/** Next's `Metadata` fields for a page's head data (`headData`): return it from `generateMetadata`. */
export interface ShadeMetadata {
  title: string
  description?: string
  alternates?: { canonical?: string, languages?: Record<string, string> }
  openGraph: { title: string, type?: string, description?: string, url?: string, siteName?: string, locale?: string, images?: { url: string, alt?: string, width?: number, height?: number }[] }
  twitter?: { card: 'summary_large_image' }
  robots?: { index: false }
}

/** The head data (`headData` of `@shadecms/render`) as Next's `Metadata`, for `generateMetadata`. */
export function shadeMetadata(head: HeadData): ShadeMetadata {
  const meta = (key: string) => head.meta.find(entry => entry.property === key || entry.name === key)?.content
  const canonical = head.links.find(link => link.rel === 'canonical')?.href
  const languages = Object.fromEntries(head.links.filter(link => link.rel === 'alternate').map(link => [link.hreflang!, link.href]))
  const image = meta('og:image')
  const description = meta('description')
  const number = (key: string) => (meta(key) ? Number(meta(key)) : undefined)
  return {
    title: head.title,
    ...(description ? { description } : {}),
    ...(canonical || Object.keys(languages).length ? { alternates: { ...(canonical ? { canonical } : {}), ...(Object.keys(languages).length ? { languages } : {}) } } : {}),
    openGraph: {
      title: meta('og:title') ?? head.title,
      ...(meta('og:type') ? { type: meta('og:type')! } : {}),
      ...(meta('og:description') ? { description: meta('og:description')! } : {}),
      ...(meta('og:url') ? { url: meta('og:url')! } : {}),
      ...(meta('og:site_name') ? { siteName: meta('og:site_name')! } : {}),
      ...(meta('og:locale') ? { locale: meta('og:locale')! } : {}),
      ...(image ? { images: [{ url: image, ...(meta('og:image:alt') ? { alt: meta('og:image:alt')! } : {}), ...(number('og:image:width') ? { width: number('og:image:width')! } : {}), ...(number('og:image:height') ? { height: number('og:image:height')! } : {}) }] } : {})
    },
    ...(meta('twitter:card') ? { twitter: { card: 'summary_large_image' as const } } : {}),
    ...(meta('robots') ? { robots: { index: false as const } } : {})
  }
}
