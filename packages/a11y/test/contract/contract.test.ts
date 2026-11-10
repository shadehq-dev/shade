import { isVoid, SCHEMA_VERSION, validateTree, type JsonValue, type TreeNode } from '@shadestack/tree'
import contract from '@shadestack/render/renderer-contract.json' with { type: 'json' }
import { describe, expect, it } from 'vitest'
import { renderPage, type Known, type RenderedNode } from '../../src/render.ts'
import { Reporter } from '../../src/report.ts'
import { interfaces } from '../testing/helpers.ts'
import { textIn } from '../../src/text.ts'

/*
 * The renderers' contract (decision 0016, B4): what the checker assumes a renderer renders, pinned as fixtures in
 * `@shadestack/render`'s `conformance/renderer-contract.json`. This test renders each case with the checker's own
 * expansion and compares the HTML; render's conformance suite holds every renderer to the same cases (render is only
 * the test's: the checker doesn't depend on it).
 */

interface ContractCase {
  name: string
  page: TreeNode[]
  components: Record<string, TreeNode[]>
  /** The components' property defaults, by component. */
  defaults?: Record<string, Record<string, JsonValue>>
  main?: boolean
  html: string
}

const fixtures = contract as unknown as { cases: ContractCase[] }

const ENGLISH = { code: 'en', fallback: 'en' }
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** An attribute as HTML: a text in English, a number, a boolean set or left out. */
function attribute(name: string, value: Known): string {
  if (!value.known) throw new Error(`The fixture's ${name} is not known`)
  if (value.value === false) return ''
  if (value.value === true) return ` ${name}`
  return ` ${name}="${escape(textIn(value, ENGLISH) ?? '')}"`
}

/** The rendered page as HTML, as a renderer writes it for the English page. Fixtures hold no unknown branch. */
function html(nodes: readonly RenderedNode[]): string {
  return nodes.map((node) => {
    switch (node.kind) {
      case 'text': return escape(textIn(node.value, ENGLISH) ?? '')
      case 'element': {
        const classes = node.classes.length ? ` class="${node.classes.join(' ')}"` : ''
        const attributes = [...node.attributes].map(([name, value]) => attribute(name, value)).join('')
        const open = `<${node.tag}${attributes}${classes}>`
        return isVoid(node.tag) ? open : `${open}${html(node.children)}</${node.tag}>`
      }
      default: throw new Error(`The fixture renders ${node.kind}, which isn't known when the page is checked`)
    }
  }).join('')
}

describe('the renderers\' contract', () => {
  it.each(fixtures.cases.map(fixture => [fixture.name, fixture] as const))('%s', (_, fixture) => {
    // Every tree in it is one that can be stored.
    const library = Object.fromEntries(Object.entries(fixture.components).map(([name, nodes]) => [name, { nodes }]))
    const lookup = interfaces(library)
    const valid = (nodes: TreeNode[], kind: 'page' | 'component') => validateTree({ version: SCHEMA_VERSION, nodes }, { kind, components: lookup, expressions: () => null })
    expect(valid(fixture.page, 'page').ok).toBe(true)
    for (const nodes of Object.values(fixture.components)) expect(valid(nodes, 'component').ok).toBe(true)

    const reporter = new Reporter()
    const page = renderPage({
      parts: [{ id: 'page-1', tree: { version: SCHEMA_VERSION, nodes: fixture.page }, ...(fixture.main ? { main: true } : {}) }],
      component: name => Object.hasOwn(fixture.components, name)
        ? { tree: { version: SCHEMA_VERSION, nodes: fixture.components[name]! }, defaults: fixture.defaults?.[name] ?? {} }
        : undefined
    }, reporter)
    expect(reporter.report(10)).toEqual({ errors: [], warnings: [] })
    expect(html(page!.nodes)).toBe(fixture.html)
  })
})
