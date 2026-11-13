import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineIslands } from '../../src/dom/index.ts'
import { islandDataScript } from '../../src/island-script.ts'
import { ISLAND_DATA_ATTRIBUTE } from '../../src/island-data.ts'
import type { ClientIslandData } from '../../src/resolved.ts'

afterEach(() => vi.unstubAllGlobals())

/** The text a browser's parser gives a `<script>` back: what is between the tags, up to the first `</script`. */
function scriptText(html: string): string {
  const match = /^<script type="application\/json" data-shade-island-data>([\s\S]*?)<\/script>$/i.exec(html)
  if (!match) throw new Error(`not one script element: ${html}`)
  return match[1]!
}

const island = { key: 'k1', state: { text: '</script><img src=x onerror=alert(1)> & ' } } as unknown as ClientIslandData

describe('islandDataScript', () => {
  it('writes the data as one script element that nothing in the state can end', () => {
    const html = islandDataScript(island)
    expect(html.startsWith(`<script type="application/json" ${ISLAND_DATA_ATTRIBUTE}>`)).toBe(true)
    expect(html.match(/<\/script/gi)).toHaveLength(1)
    expect(html).not.toContain('<img')
    expect(JSON.parse(scriptText(html))).toEqual(island)
  })
})

/** A `<shade-island>` and what defineIslands needs from the DOM, with the data script that follows it (or not yet). */
function setup(readyState: 'loading' | 'complete') {
  let created: (new () => { connectedCallback: () => void, disconnectedCallback: () => void }) | null = null
  const registry = { get: () => undefined, define: (_name: string, type: typeof created) => void (created = type) } as unknown as CustomElementRegistry
  const listeners: Array<() => void> = []
  const document = {
    readyState,
    addEventListener: (_type: string, listener: () => void) => void listeners.push(listener)
  }
  vi.stubGlobal('HTMLElement', function HTMLElement() {})
  vi.stubGlobal('document', document)
  defineIslands({}, registry)
  const element = new created!() as unknown as { connectedCallback: () => void, nextElementSibling: unknown, getAttribute: (name: string) => string | null, ownerDocument: unknown }
  element.getAttribute = () => 'k1'
  element.ownerDocument = document
  element.nextElementSibling = null
  const script = {
    localName: 'script',
    hasAttribute: (name: string) => name === ISLAND_DATA_ATTRIBUTE,
    textContent: scriptText(islandDataScript({ key: 'k1' } as unknown as ClientIslandData))
  }
  return { element, script, listeners, done: () => (element as unknown as { connectedCallback: () => void }).connectedCallback() }
}

describe('defineIslands', () => {
  it('tries again when the document has finished loading if the data script is not there yet', () => {
    const { element, script, listeners, done } = setup('loading')
    done()
    expect(listeners).toHaveLength(1)
    const read = vi.fn(() => script.textContent)
    Object.defineProperty(script, 'textContent', { get: read })
    element.nextElementSibling = script
    // The parser reached the script: the second look reads its data.
    listeners[0]!()
    expect(read).toHaveBeenCalled()
  })

  it('does not wait when the document is already loaded', () => {
    const { listeners, done } = setup('complete')
    done()
    expect(listeners).toHaveLength(0)
  })
})
