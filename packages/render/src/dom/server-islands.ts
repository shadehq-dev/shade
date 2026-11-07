import { DEFER_ATTRIBUTE, SERVER_ISLAND_PARAMETER, SERVER_ISLAND_ROUTE } from '../defer'
import { ISLAND_TAG } from '../resolved'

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
 * Fills every deferred server island under `root` not filled yet for its sealed payload: one request each. Safe to call
 * again (after a page change, say): a wrapper already filled for the same payload is left alone, and an answer that
 * comes after its wrapper changed or left the page is dropped.
 */
export async function loadServerIslands(root: ParentNode = document, fetcher: typeof fetch = fetch): Promise<void> {
  const wrappers = [...root.querySelectorAll(`${ISLAND_TAG}[${DEFER_ATTRIBUTE}]`)]
  await Promise.all(wrappers.map(async (wrapper) => {
    const token = wrapper.getAttribute(DEFER_ATTRIBUTE)
    if (!token || LOADED.get(wrapper) === token) return
    LOADED.set(wrapper, token)
    try {
      const response = await fetcher(`${SERVER_ISLAND_ROUTE}?${SERVER_ISLAND_PARAMETER}=${encodeURIComponent(token)}`, { credentials: 'same-origin', headers: { accept: 'text/html' } })
      if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('text/html')) return
      const html = await response.text()
      if (!wrapper.isConnected || wrapper.getAttribute(DEFER_ATTRIBUTE) !== token) return
      const template = wrapper.ownerDocument.createElement('template')
      template.innerHTML = html
      wrapper.replaceChildren(template.content)
    } catch {
      // The site's server is away: the island stays empty, as for nobody.
    }
  }))
}
