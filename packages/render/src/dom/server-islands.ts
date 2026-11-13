import { DEFER_ATTRIBUTE, SERVER_ISLAND_PARAMETER, SERVER_ISLAND_ROUTE } from '../defer.ts'
import { ISLAND_TAG } from '../resolved.ts'

/*
 * `@shadestack/render/server-islands`: deferred server islands in the browser (decision 0017), for Next, Nuxt and
 * SvelteKit, loaded on its own only by a page that has some: each placeholder holding a sealed payload is filled from
 * the site's own route, on the same origin so the visitor's sign-in cookie goes along.
 * The answer is the core's own HTML (`toHtml`, which escapes and checks every name), parsed in a `<template>` so no
 * script in it could run, and put inside the wrapper, which keeps its attributes. Until then, and when the request
 * fails, the wrapper stays empty, as Astro's fallback does: nothing is announced either way.
 */

/** The sealed payload each wrapper was last filled for (or is being filled for). */
const LOADED = new WeakMap<Element, string>()

/**
 * A base path as the frameworks give it: empty, `/`, or `/`-led segments of URL path characters, with or without a
 * trailing `/`. No `//`, `\`, scheme, query or fragment, so the route can only be a path on the page's own origin.
 */
const BASE_PATH = /^(?:\/[\w.~!$&'()*+,;=:@%-]+)*\/?$/

/** What the frameworks pass: the site's base path (Next's `basePath`, SvelteKit's `paths.base`, Nuxt's `app.baseURL`). */
export interface ServerIslandsOptions {
  /** The site's base path, where its island route is: `<base>/shade-island`. Default: the origin's root. */
  base?: string
  root?: ParentNode
  fetcher?: typeof fetch
}

/** The island route under `base`; throws for a base that isn't a same-origin path. */
export function serverIslandAddress(base = ''): string {
  if (!BASE_PATH.test(base)) throw new Error(`SHADE: the base path for the island route must be a path starting with "/", without "//"; got ${JSON.stringify(base)}`)
  return `${base.replace(/\/$/, '')}${SERVER_ISLAND_ROUTE}`
}

/**
 * Fills every deferred server island under `root` not filled yet for its sealed payload: one request each, to
 * `<base>/shade-island`. Safe to call again (after a page change, say): a wrapper already filled for the same payload
 * is left alone, one whose request failed or was refused is asked again, and an answer that comes after its wrapper
 * changed or left the page is dropped.
 */
export async function loadServerIslands({ base, root = document, fetcher = fetch }: ServerIslandsOptions = {}): Promise<void> {
  const route = serverIslandAddress(base)
  const wrappers = [...root.querySelectorAll(`${ISLAND_TAG}[${DEFER_ATTRIBUTE}]`)]
  await Promise.all(wrappers.map(async (wrapper) => {
    const token = wrapper.getAttribute(DEFER_ATTRIBUTE)
    if (!token || LOADED.get(wrapper) === token) return
    LOADED.set(wrapper, token)
    let filled = false
    try {
      const response = await fetcher(`${route}?${SERVER_ISLAND_PARAMETER}=${encodeURIComponent(token)}`, { credentials: 'same-origin', headers: { accept: 'text/html' } })
      if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('text/html')) return
      const html = await response.text()
      if (!wrapper.isConnected || wrapper.getAttribute(DEFER_ATTRIBUTE) !== token) return
      const template = wrapper.ownerDocument.createElement('template')
      template.innerHTML = html
      wrapper.replaceChildren(template.content)
      filled = true
    } catch {
      // The site's server is away: the island stays empty, as for nobody.
    } finally {
      // Not filled: the next call asks again, unless a newer call is already asking for another payload.
      if (!filled && LOADED.get(wrapper) === token) LOADED.delete(wrapper)
    }
  }))
}
