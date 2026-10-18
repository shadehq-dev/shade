'use client'

import { createElement, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { callVisitorRoute } from '@shadecms/client'
import { createIsland, listenIsland, type ResolvedClientIsland } from '@shadecms/render'
import { reactProps, renderNode } from './nodes'

/*
 * A client island (decision 0063) as a React client component: the island's state in `useSyncExternalStore`, its view
 * rendered by React, its events caught on its wrapper and run by `@shadecms/render`'s islands' runtime, so a click
 * does exactly what it does with the other frameworks. Plugin routes are called with `callVisitorRoute` (decision
 * 0053).
 */
export function ShadeClientIsland({ node }: { node: ResolvedClientIsland }): ReactNode {
  const [island] = useState(() => createIsland(node.island, { callRoute: (plugin, route, options) => callVisitorRoute(plugin, route, options) }))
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
    void import('@shadecms/render/dom').then(dom => dom.defineWidgets())
  }, [])
  return null
}
