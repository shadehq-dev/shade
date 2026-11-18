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
  /**
   * The island route's own origin, when it runs at another address of the same site than the page (a static host's
   * page, the route on the instance, plan FK1): `<origin>/shade-island`, asked with the visitor's cookies for that
   * address. An http(s) origin as the build was given it, without a path; `base` is then not used.
   */
  origin?: string
  root?: ParentNode
  fetcher?: typeof fetch
}

/** The island route at `origin`; throws for anything but an http(s) origin without a path, query or fragment. */
export function serverIslandOrigin(origin: string): string {
  let url: URL | null = null
  try {
    url = new URL(origin)
  } catch {
    // Not an address: refused below.
  }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== origin.replace(/\/$/, '')) {
    throw new Error(`SHADE: the island route's origin must be an http(s) address without a path, such as https://islands.api.example.com; got ${JSON.stringify(origin)}`)
  }
  return `${url.origin}${SERVER_ISLAND_ROUTE}`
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
export async function loadServerIslands({ base, origin, root = document, fetcher = fetch }: ServerIslandsOptions = {}): Promise<void> {
  const route = origin === undefined ? serverIslandAddress(base) : serverIslandOrigin(origin)
  const credentials: RequestCredentials = origin === undefined ? 'same-origin' : 'include'
  const wrappers = [...root.querySelectorAll(`${ISLAND_TAG}[${DEFER_ATTRIBUTE}]`)]
  await Promise.all(wrappers.map(async (wrapper) => {
    const token = wrapper.getAttribute(DEFER_ATTRIBUTE)
    if (!token || LOADED.get(wrapper) === token) return
    LOADED.set(wrapper, token)
    let filled = false
    try {
      const response = await fetcher(`${route}?${SERVER_ISLAND_PARAMETER}=${encodeURIComponent(token)}`, { credentials, headers: { accept: 'text/html' } })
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
