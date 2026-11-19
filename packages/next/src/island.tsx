'use client'

import { createElement, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { connectIsland, createIsland, type ResolvedClientIsland } from '@shadestack/render/island'
import { reactProps, renderNode } from './nodes.tsx'

/*
 * A client island (decision 0017) as a React client component: the island's state in `useSyncExternalStore`, its view
 * rendered by React, its events caught on its wrapper and run by `@shadestack/render`'s islands' runtime, so a click
 * does exactly what it does with the other frameworks. Plugin routes are called with `callAccountRoute` (decision
 * 0011), a chunk of its own loaded on the first call. It loads only the islands' runtime (`@shadestack/render/island`), never the resolver or the tree's schemas.
 *
 * The island is made from its data, and made again when the data changes (`router.refresh()` after a publish, the
 * next page of the same route): the old one stops listening, the new one starts.
 */
export function ShadeClientIsland({ node }: { node: ResolvedClientIsland }): ReactNode {
  const island = useMemo(() => createIsland(node.island, { callRoute: (plugin, route, options) => import('@shadestack/client/account').then(user => user.callAccountRoute(plugin, route, options)), solveChallenge: challenge => import('@shadestack/client/challenge').then(solver => solver.solveChallenge(challenge)) }), [node.island])
  useSyncExternalStore(island.subscribe, island.version, island.version)
  const root = useRef<HTMLElement>(null)
  useEffect(() => (root.current ? connectIsland(island, root.current) : undefined), [island])
  return createElement('shade-island', { ...reactProps('shade-island', node.attributes), ref: root }, ...island.view().map((child, index) => renderNode(child, index)))
}

/** Defines SHADE's widgets' elements in the browser (`shade-dialog`, `shade-tabs`, `shade-menu`). Renders nothing. */
export function ShadeWidgets(): ReactNode {
  useEffect(() => {
    void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
  }, [])
  return null
}

/**
 * Fills a static page's deferred server islands (decision 0017) from the site's island route, for the visitor, once
 * the page is mounted, and again when the page's sealed payloads change (`islands`, their fingerprint), under the
 * site's base path (`base`, Next's `basePath`). Renders nothing.
 */
export function ShadeServerIslands({ islands, base }: { islands: string, base: string }): ReactNode {
  useEffect(() => {
    if (!islands) return
    void import('@shadestack/render/server-islands').then(loader => loader.loadServerIslands({ base }))
  }, [islands, base])
  return null
}

/**
 * A page's interactions (decision 0015) running in the browser: the runtime is loaded once the page is mounted, given
 * the interactions as data (it reads them itself) and started as with every framework (`bootPageInteractions`); it stops
 * when the page goes. `ShadeTree` renders it only for a page that has interactions. Renders nothing.
 */
export function ShadeInteractions({ interactions }: { interactions: unknown }): ReactNode {
  useEffect(() => {
    let stop = () => {}
    let gone = false
    void import('@shadestack/interactions/runtime').then((runtime) => {
      if (!gone) stop = runtime.bootPageInteractions({ interactions })
    })
    return () => {
      gone = true
      stop()
    }
  }, [interactions])
  return null
}
