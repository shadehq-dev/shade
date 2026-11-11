import type { StyleSheet } from '@shadestack/styles'
import {
  describeComponent,
  SCHEMA_VERSION,
  validateTree,
  type AttributeLiteral,
  type ComponentInterface,
  type ComponentProperty,
  type ElementNode,
  type Expression,
  type NodeTree,
  type TreeNode,
  type Translated,
  type Value,
  WIDGETS,
  type WidgetName
} from '@shadestack/tree'
import { expect } from 'vitest'
import { checkAccessibility } from '../../src/check.ts'
import type { AccessibilityIssue, AccessibilityReport, CheckInput, ComponentEntry } from '../../src/model.ts'
import type { RuleId } from '../../src/rules.ts'

/*
 * Builders for the package's tests: short trees that read like the HTML they stand for. Every page and component a
 * test checks is first validated with `@shadestack/tree`'s `validateTree` (its nesting rules, components seen through
 * with `describeComponent`, every binding accepted), so the tests check trees that can be stored.
 */

let counter = 0
const nextId = () => `n${++counter}`

export const lit = <T>(value: T): Value<T> => ({ kind: 'literal', value })
export const path = (root: string, ...keys: string[]): Expression => ({ type: 'path', root, keys })
/** A binding to an instance's property: `props.<name>`. */
export const prop = (name: string): Value<never> => ({ kind: 'binding', expression: path('props', name) })
/** A binding to the page's entry: `entry.<field>`, unknown when the page is checked. */
export const entry = (field: string): Value<never> => ({ kind: 'binding', expression: path('entry', field) })

export function txt(value: string | Translated | Value<Translated>, id = nextId()): TreeNode {
  const v: Value<Translated> = typeof value === 'string' ? lit({ en: value }) : 'kind' in value ? value as Value<Translated> : lit(value as Translated)
  return { id, type: 'text', value: v }
}

type Attributes = Record<string, AttributeLiteral | Value<AttributeLiteral>>

/** An element; string attributes of text kinds (`alt`, `aria-label`, `title`, `placeholder`, `label`) become `{ en }`. */
export function el(tag: string, attributes: Attributes = {}, children?: TreeNode[], options: { id?: string, classes?: string[] } = {}): ElementNode {
  const TEXT = new Set(['alt', 'aria-label', 'title', 'placeholder', 'label', 'abbr'])
  const wrapped = Object.fromEntries(Object.entries(attributes).map(([name, value]) => {
    if (value && typeof value === 'object' && 'kind' in value && (value.kind === 'literal' || value.kind === 'binding')) return [name, value as Value<AttributeLiteral>]
    return [name, lit(TEXT.has(name) && typeof value === 'string' ? { en: value } : value as AttributeLiteral)]
  }))
  return {
    id: options.id ?? nextId(),
    type: 'element',
    tag,
    ...(Object.keys(wrapped).length ? { attributes: wrapped } : {}),
    ...(options.classes ? { classes: options.classes } : {}),
    ...(children ? { children } : {})
  }
}

export const iff = (condition: Value<boolean>, then: TreeNode[], otherwise?: TreeNode[], id = nextId()): TreeNode => ({ id, type: 'if', condition, then, ...(otherwise ? { else: otherwise } : {}) })
/** An Each over `entry.items`, keyed by `item.id`. */
export const each = (children: TreeNode[], empty?: TreeNode[], id = nextId()): TreeNode => ({
  id,
  type: 'each',
  source: entry('items'),
  item: 'item',
  key: path('item', 'id'),
  children,
  ...(empty ? { empty } : {})
})
export const slot = (name: string, fallback?: TreeNode[], id = nextId()): TreeNode => ({ id, type: 'slot', name, ...(fallback ? { fallback } : {}) })
export const island = (children: TreeNode[], id = nextId()): TreeNode => ({ id, type: 'island', render: 'server', children })
export const embed = (html: string, id = nextId()): TreeNode => ({ id, type: 'embed', html })

export function use(component: string, options: { props?: Record<string, Value<never> | Value<unknown>>, slots?: Record<string, TreeNode[]>, classes?: string[] } = {}, id = nextId()): TreeNode {
  return {
    id,
    type: 'component',
    component,
    ...(options.props ? { props: options.props as never } : {}),
    ...(options.slots ? { slots: options.slots } : {}),
    ...(options.classes ? { classes: options.classes } : {})
  }
}

export const tree = (...nodes: TreeNode[]): NodeTree => ({ version: SCHEMA_VERSION, nodes })

/** A component for the tests: its tree, the types of its properties (default text) and what the library stores. */
export interface TestComponent {
  nodes: TreeNode[]
  props?: Record<string, ComponentProperty>
  /** What the library stores besides the tree; `{ tree: undefined, code: true }` makes it a code component. */
  entry?: ComponentEntry
}

/** The properties a component's tree reads (`props.x`), typed: a toggle where an If reads it, else text. */
function propsRead(nodes: readonly TreeNode[]): Record<string, ComponentProperty> {
  const found: Record<string, ComponentProperty> = {}
  const visit = (value: unknown, toggle: boolean) => {
    if (!value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    if (record.type === 'path' && record.root === 'props' && Array.isArray(record.keys)) found[record.keys[0] as string] ??= { type: toggle ? 'toggle' : 'text' }
    for (const [key, inner] of Object.entries(record)) visit(inner, toggle || key === 'condition')
  }
  visit(nodes, false)
  return found
}

/**
 * The library's interfaces, computed from the components' trees as C5 will, inner components first; SHADE's widgets by
 * their `shade:` names, as the website plugin's lookup gives them.
 */
export function interfaces(components: Record<string, TestComponent>): (name: string) => ComponentInterface | undefined {
  const library: Record<string, ComponentInterface> = {}
  const lookup = (name: string) => name.startsWith('shade:') ? WIDGETS[name as WidgetName] : Object.hasOwn(library, name) ? library[name] : undefined
  const pending = Object.keys(components)
  // Each component may use others: describe until every one is described (the tests' libraries have no cycles).
  for (let round = 0; round < pending.length + 1; round++) {
    for (const name of pending) {
      const { nodes, props } = components[name]!
      library[name] = { props: { ...propsRead(nodes), ...props }, ...describeComponent(nodes, { components: lookup }) }
    }
  }
  return lookup
}

export interface TestPage {
  page?: TreeNode[]
  components?: Record<string, TestComponent>
  styles?: StyleSheet
  languages?: CheckInput['languages']
  layout?: { before?: TreeNode[][], after?: TreeNode[][], main?: boolean }
  colors?: CheckInput['colors']
  limits?: CheckInput['limits']
  reservedIds?: CheckInput['reservedIds']
  /** Leave out the check that the trees are valid (for the tests of what the checker refuses). */
  unchecked?: boolean
}

function expectValid(nodes: TreeNode[], kind: 'page' | 'component', lookup: (name: string) => ComponentInterface | undefined, languages?: CheckInput['languages']) {
  const result = validateTree(tree(...nodes), { kind, components: lookup, expressions: () => null, embeds: true, ...(languages ? { languages } : {}) })
  if (!result.ok) throw new Error(`Not a valid ${kind} tree: ${JSON.stringify(result.issues, null, 2)}`)
}

/** Checks a page (after validating every tree in it), with its components as the library. */
export function checkPage(test: TestPage | TreeNode[]): AccessibilityReport {
  const input: TestPage = Array.isArray(test) ? { page: test } : test
  const components = input.components ?? {}
  const lookup = interfaces(components)
  if (!input.unchecked) {
    expectValid(input.page ?? [], 'page', lookup, input.languages)
    for (const component of Object.values(components)) expectValid(component.nodes, 'component', lookup, input.languages)
    for (const part of [...input.layout?.before ?? [], ...input.layout?.after ?? []]) expectValid(part, 'page', lookup, input.languages)
  }
  const library: Record<string, ComponentEntry> = Object.fromEntries(Object.entries(components).map(([name, component]) => [name, { tree: tree(...component.nodes), ...component.entry }]))
  return checkAccessibility({
    page: { id: 'page-1', tree: tree(...input.page ?? []) },
    components: library,
    ...(input.styles ? { styles: input.styles } : {}),
    ...(input.languages ? { languages: input.languages } : {}),
    ...(input.colors ? { colors: input.colors } : {}),
    ...(input.limits ? { limits: input.limits } : {}),
    ...(input.reservedIds ? { reservedIds: input.reservedIds } : {}),
    ...(input.layout
      ? { layout: {
          before: (input.layout.before ?? []).map((nodes, index) => ({ id: `before-${index}`, tree: tree(...nodes) })),
          after: (input.layout.after ?? []).map((nodes, index) => ({ id: `after-${index}`, tree: tree(...nodes) })),
          main: input.layout.main
        } }
      : {})
  })
}

/** Every issue of a report, errors first. */
export const all = (report: AccessibilityReport): AccessibilityIssue[] => [...report.errors, ...report.warnings]

/** The issues of one rule. */
export const issuesOf = (report: AccessibilityReport, rule: RuleId): AccessibilityIssue[] => all(report).filter(issue => issue.rule === rule)

/** The rules a report names, in order, without the ones every page gets in a small test (no h1, no main). */
export function rulesOf(report: AccessibilityReport, options: { keep?: readonly RuleId[] } = {}): RuleId[] {
  const quiet: RuleId[] = ['heading-missing', 'main-missing']
  return all(report).map(issue => issue.rule).filter(rule => !quiet.includes(rule) || options.keep?.includes(rule))
}

/** A page wrapper with an h1 and a main, so tests of one rule don't also get the page-level warnings. */
export const inMain = (...nodes: TreeNode[]): TreeNode[] => [el('main', {}, [el('h1', {}, [txt('Title')]), ...nodes])]

/** Expects exactly these rules (page-level warnings aside), on these nodes. */
export function expectIssues(report: AccessibilityReport, expected: { rule: RuleId, nodeId?: string }[]): void {
  const found = all(report).filter(issue => !['heading-missing', 'main-missing'].includes(issue.rule)).map(issue => ({ rule: issue.rule, ...(expected.some(item => item.nodeId !== undefined) ? { nodeId: issue.nodeId } : {}) }))
  expect(found).toEqual(expected.map(item => ({ rule: item.rule, ...(expected.some(other => other.nodeId !== undefined) ? { nodeId: item.nodeId } : {}) })))
}
