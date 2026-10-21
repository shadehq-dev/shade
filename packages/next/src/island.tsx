'use client'

import { createElement, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { callVisitorRoute } from '@shadestack/client/visitor'
import { createIsland, listenIsland, type ResolvedClientIsland } from '@shadestack/render/island'
import { reactProps, renderNode } from './nodes'

/*
 * A client island (decision 0017) as a React client component: the island's state in `useSyncExternalStore`, its view
 * rendered by React, its events caught on its wrapper and run by `@shadestack/render`'s islands' runtime, so a click
 * does exactly what it does with the other frameworks. Plugin routes are called with `callVisitorRoute` (decision
 * 0011). It loads only the islands' runtime (`@shadestack/render/island`), never the resolver or the tree's schemas.
 *
 * The island is made from its data, and made again when the data changes (`router.refresh()` after a publish, the
 * next page of the same route): the old one stops listening, the new one starts.
 */
export function ShadeClientIsland({ node }: { node: ResolvedClientIsland }): ReactNode {
  const island = useMemo(() => createIsland(node.island, { callRoute: (plugin, route, options) => callVisitorRoute(plugin, route, options) }), [node.island])
  useSyncExternalStore(island.subscribe, island.version, island.version)
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!root.current) return
    const stop = listenIsland(root.current, island)
    void island.start(root.current)
    return stop
  }, [island])
  return createElement('shade-island', { ...reactProps('shade-island', node.attributes), ref: root }, ...island.view().map((child, index) => renderNode(child, index)))
}

/** Defines SHADE's widgets' elements in the browser (`shade-dialog`, `shade-tabs`, `shade-menu`). Renders nothing. */
export function ShadeWidgets(): ReactNode {
  useEffect(() => {
    void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
  }, [])
  return null
}
