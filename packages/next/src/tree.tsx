import { createElement, Fragment, type ReactNode } from 'react'
import { hasPageInteractions } from '@shadestack/interactions/present'
import type { HeadData, RenderResult } from '@shadestack/render'
import { deferredIslands, isScriptJson, reportRenderIssues } from '@shadestack/render/island'
import { ShadeClientIsland, ShadeInteractions, ShadeServerIslands, ShadeWidgets } from './island.tsx'
import { renderNodes, type CodeComponents } from './nodes.tsx'

/**
 * A page of the new website editor (decision 0017): the resolved tree of `resolvePage` (`@shadestack/render`) as React
 * elements, in a server component. Client islands hydrate as client components; server islands render inline, with
 * the visitor the page passed to `resolvePage` (resolve on a dynamic route, with the visitor's projection, for pages
 * that have them), or, on a static page, as placeholders filled in the browser from the site's island route
 * (`deferServerIslands`, `serverIslandRoute`). Link `@shadestack/render/render.css` and the site's compiled styles once in the root layout. Code
 * components (decision 0021): pass the frontend's components by name as `code`, the names the page gave `resolvePage`
 * as `codeComponents`. A page's interactions (`interactions`, as the content API gives them) run in the browser.
 * A site under a base path passes its `basePath` from `next.config` (default: none), so the loader asks
 * `<basePath>/shade-island`. A page that is the visitor's own (`personal`) that `shadeNoStore` never saw is told once
 * on the server: a shared cache might keep it.
 */
export function ShadeTree({ result, code, interactions, basePath = '' }: { result: Pick<RenderResult, 'nodes'> & Partial<Pick<RenderResult, 'personal' | 'issues'>>, code?: CodeComponents, interactions?: unknown, basePath?: string }): ReactNode {
  // What the render left out and why, for whoever runs the site (on the server, once per issue).
  reportRenderIssues(result)
  if (result.personal && !keptFromCaches.has(result) && !toldNoStore && typeof window === 'undefined') {
    toldNoStore = true
    console.warn('[shade] A page rendered for a visitor (result.personal) without `await shadeNoStore(result)`: a shared cache may keep it for others. Call it in the page before rendering.')
  }
  const deferred = deferredIslands(result.nodes)
  return createElement(
    Fragment,
    null,
    renderNodes(result.nodes, ShadeClientIsland, code),
    createElement(ShadeWidgets),
    deferred.length ? createElement(ShadeServerIslands, { islands: fingerprint(deferred), base: basePath }) : null,
    hasPageInteractions(interactions) ? createElement(ShadeInteractions, { interactions }) : null
  )
}

/** A short fingerprint of the page's sealed payloads, so the loader runs again when they change (the payloads are long). */
function fingerprint(tokens: readonly string[]): string {
  let hash = 5381
  for (const token of tokens) for (let index = 0; index < token.length; index++) hash = ((hash * 33) ^ token.charCodeAt(index)) >>> 0
  return `:${hash.toString(36)}`
}

/**
 * A page's structured data (`headData`'s `jsonLd`) as `<script type="application/ld+json">`, which Next's `Metadata`
 * has no field for: put it in the page. Each is `scriptJson`'s output (no `<`, `>` or `&` in it, so nothing can end
 * the script), which is why this is the one place a script's text is written as it is; one that isn't
 * (`isScriptJson`) is left out.
 */
export function ShadeJsonLd({ head }: { head: Pick<HeadData, 'jsonLd'> }): ReactNode {
  return createElement(Fragment, null, ...(head.jsonLd ?? []).filter(isScriptJson).map((json, index) => createElement('script', { key: index, type: 'application/ld+json', dangerouslySetInnerHTML: { __html: json } })))
}

/** The results `shadeNoStore` kept out of shared caches, and whether `ShadeTree` told of one it didn't (once). */
const keptFromCaches = new WeakSet<object>()
let toldNoStore = false

/**
 * Keeps a page that is the visitor's own (`result.personal`: a server island rendered for them) out of every shared
 * cache: call it in the page before rendering. It makes the route dynamic (`connection()`), which Next answers with
 * `Cache-Control: private, no-cache, no-store`, also on a route that would otherwise be static or revalidated.
 */
export async function shadeNoStore(result: Pick<RenderResult, 'personal'>): Promise<void> {
  if (!result.personal) return
  keptFromCaches.add(result)
  // Loaded only when needed, so this module stays importable wherever `ShadeTree` is.
  const { connection } = await import('next/server')
  await connection()
}

/** Next's `Metadata` fields for a page's head data (`headData`): return it from `generateMetadata`. */
export interface ShadeMetadata {
  title: string
  description?: string
  alternates?: { canonical?: string, languages?: Record<string, string> }
  openGraph: { title: string, type?: string, description?: string, url?: string, siteName?: string, locale?: string, images?: { url: string, alt?: string, width?: number, height?: number }[] }
  twitter?: { card: 'summary' | 'summary_large_image' }
  robots?: { index: boolean, follow: boolean }
  /** Every other meta tag of the head data, by its name or property, so none is lost. */
  other?: Record<string, string>
}

/** The meta tags `shadeMetadata` maps to Next's own fields; the rest go in `other`. */
const MAPPED_META = new Set(['description', 'robots', 'twitter:card', 'og:title', 'og:type', 'og:description', 'og:url', 'og:site_name', 'og:locale', 'og:image', 'og:image:alt', 'og:image:width', 'og:image:height'])

/** The head data (`headData` of `@shadestack/render`) as Next's `Metadata`, for `generateMetadata`. */
export function shadeMetadata(head: HeadData): ShadeMetadata {
  const meta = (key: string) => head.meta.find(entry => entry.property === key || entry.name === key)?.content
  const canonical = head.links.find(link => link.rel === 'canonical')?.href
  const languages = Object.fromEntries(head.links.filter(link => link.rel === 'alternate').map(link => [link.hreflang!, link.href]))
  const image = meta('og:image')
  const description = meta('description')
  const number = (key: string) => (meta(key) ? Number(meta(key)) : undefined)
  const robots = meta('robots')?.toLowerCase().split(',').map(part => part.trim())
  const card = meta('twitter:card')
  const other = Object.fromEntries(head.meta.flatMap((entry) => {
    const key = entry.name ?? entry.property
    return key && !MAPPED_META.has(key) ? [[key, entry.content]] : []
  }))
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
    ...(card === 'summary' || card === 'summary_large_image' ? { twitter: { card } } : {}),
    ...(robots ? { robots: { index: !robots.includes('noindex') && !robots.includes('none'), follow: !robots.includes('nofollow') && !robots.includes('none') } } : {}),
    ...(Object.keys(other).length ? { other } : {})
  }
}
