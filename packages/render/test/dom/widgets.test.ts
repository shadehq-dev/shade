import { afterEach, describe, expect, it, vi } from 'vitest'
import { WIDGET_TAGS } from '../../src/resolved'
import { defineWidgets } from '../../src/dom/widgets'

describe('defineWidgets', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // The frameworks learn SHADE's elements from WIDGET_TAGS (SHADE_ELEMENT_TAGS): exactly the widgets defined here.
  it('defines exactly the widgets WIDGET_TAGS names, once', () => {
    vi.stubGlobal('HTMLElement', function HTMLElement() {})
    const defined = new Map<string, unknown>()
    const registry = { get: (name: string) => defined.get(name), define: (name: string, element: unknown) => void defined.set(name, element) } as unknown as CustomElementRegistry
    defineWidgets(registry)
    defineWidgets(registry)
    expect([...defined.keys()].sort()).toEqual([...WIDGET_TAGS].sort())
  })
})
