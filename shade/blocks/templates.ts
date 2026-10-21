import type { BlockNode } from './types'

/*
 * Blocks built from existing blocks (decision 0007): an untrusted plugin's block is a template, a tree of built-in
 * blocks whose props may take the block's own field values. Browser- and site-safe: the site expands these blocks
 * when it renders them, with the templates it gets with the site's data, so no plugin code reaches visitors.
 *
 * In a template's props:
 * - a string may hold `{{field}}`, replaced by that text field's value;
 * - `{ "$field": "photo" }` takes the whole value of that field (an image, a link, a number, a toggle).
 */

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g

/** Every template of the site's blocks built from existing blocks, by block type. */
export type BlockTemplates = Record<string, readonly BlockNode[]>

function isFieldRef(value: unknown): value is { $field: string } {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as { $field?: unknown }).$field === 'string'
}

function fill(value: unknown, props: Record<string, unknown>): unknown {
  if (typeof value === 'string') {
    return value.replace(PLACEHOLDER, (_, name: string) => {
      const field = props[name]
      return typeof field === 'string' || typeof field === 'number' ? String(field) : ''
    })
  }
  if (isFieldRef(value)) return props[value.$field] ?? null
  if (Array.isArray(value)) return value.map(member => fill(member, props))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, fill(member, props)]))
  return value
}

function expandNodes(nodes: readonly BlockNode[], props: Record<string, unknown>, idBase: string): BlockNode[] {
  return nodes.map((node, index) => {
    const id = `${idBase}-${index}`
    return {
      ...node,
      id,
      props: fill(node.props, props) as Record<string, unknown>,
      ...(node.children ? { children: expandNodes(node.children, props, id) } : {})
    }
  })
}

/**
 * The built-in blocks a template block stands for, with its field values filled in. Ids are derived from the block's
 * own id (`<id>-0`, `<id>-0-1`), so they stay the same between renders.
 */
export function expandTemplate(node: BlockNode, template: readonly BlockNode[]): BlockNode[] {
  return expandNodes(template, node.props, node.id.slice(0, 48))
}

/** The fields a template refers to, for checking it: by `{{name}}` in text, or as a whole value (`$field`). */
export function templateFieldRefs(template: readonly BlockNode[]): { text: Set<string>, whole: Set<string> } {
  const text = new Set<string>()
  const whole = new Set<string>()
  const walk = (value: unknown): void => {
    if (typeof value === 'string') for (const match of value.matchAll(PLACEHOLDER)) text.add(match[1]!)
    else if (isFieldRef(value)) whole.add(value.$field)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') Object.values(value).forEach(walk)
  }
  const visit = (nodes: readonly BlockNode[]): void => {
    for (const node of nodes) {
      walk(node.props)
      if (node.children) visit(node.children)
    }
  }
  visit(template)
  return { text, whole }
}
