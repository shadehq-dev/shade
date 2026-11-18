import { afterEach, describe, expect, it, vi } from 'vitest'
import { WIDGET_TAGS } from '../../src/resolved.ts'
import { defineWidgets } from '../../src/dom/widgets.ts'
import { MODE_SCRIPT, MODE_STORAGE_KEY, startingMode } from '../../src/mode.ts'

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

describe('MODE_SCRIPT', () => {
  /** Runs the page's first script with `stored` in storage (or storage that throws), and says what `<html>` got. */
  function run(stored: string | null | Error): Record<string, string> {
    const attributes: Record<string, string> = {}
    const localStorage = { getItem: (key: string) => {
      if (stored instanceof Error) throw stored
      return key === MODE_STORAGE_KEY ? stored : null
    } }
    const document = { documentElement: { setAttribute: (name: string, value: string) => void (attributes[name] = value) } }
    // The script is a fixed text the page runs as it is: run it so here too.
    new Function('localStorage', 'document', MODE_SCRIPT)(localStorage, document)
    return attributes
  }

  it('sets the mode a visitor chose before the page draws, and nothing else', () => {
    expect(run('dark')).toEqual({ 'data-shade-mode': 'dark' })
    expect(run('light')).toEqual({ 'data-shade-mode': 'light' })
    expect(run(null)).toEqual({})
    expect(run('"><script>')).toEqual({})
    expect(run(new Error('storage refused'))).toEqual({})
  })
})

describe('startingMode', () => {
  const dark = { darkColors: {} }
  it('starts a site with dark colours in its default mode; the visitor\'s setting decides otherwise', () => {
    expect(startingMode({ ...dark, defaultMode: 'dark' })).toBe('dark')
    expect(startingMode({ ...dark, defaultMode: 'light' })).toBe('light')
    expect(startingMode({ ...dark, defaultMode: 'system' })).toBeUndefined()
    expect(startingMode(dark)).toBeUndefined()
  })

  it('never starts a site without dark colours in a mode, nor a page without a theme', () => {
    expect(startingMode({ darkColors: null, defaultMode: 'dark' })).toBeUndefined()
    expect(startingMode(undefined)).toBeUndefined()
  })
})
