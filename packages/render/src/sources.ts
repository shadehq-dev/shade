import { childLists, SourceLiteral, type TreeNode } from '@shadestack/tree'
import type { LibraryComponent } from './resolve.ts'

/*
 * The data sources a page needs (decision 0005), so the caller can fetch their items before rendering, which is
 * synchronous: every source an Each names in the tree, every `source` property an instance sets, and every
 * component's default for one, through the components the page uses. A source an expression computes is only known
 * while rendering; it is looked up like the others and gives no items when the caller didn't fetch it.
 */

/** A source and its parameters as one stable text, for a map of fetched items: keys in order, JSON. */
export function sourceKey(source: SourceLiteral): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted)
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted((value as Record<string, unknown>)[key])]))
    return value
  }
  return JSON.stringify([source.source, sorted(source.parameters ?? {})])
}

/** Every source the tree and the components it uses name (see above), each once. Reads trees as they are stored. */
export function pageSources(tree: unknown, components: Readonly<Record<string, LibraryComponent>> = {}): SourceLiteral[] {
  const found = new Map<string, SourceLiteral>()
  const seenComponents = new Set<string>()
  const add = (value: unknown) => {
    const parsed = SourceLiteral.safeParse(value)
    if (parsed.success) found.set(sourceKey(parsed.data), parsed.data)
  }
  const nodesOf = (stored: unknown): TreeNode[] => stored && typeof stored === 'object' && Array.isArray((stored as { nodes?: unknown }).nodes) ? (stored as { nodes: TreeNode[] }).nodes : []
  const stack: TreeNode[] = [...nodesOf(tree)]
  let budget = 100_000
  while (stack.length && budget-- > 0) {
    const node = stack.pop()!
    if (!node || typeof node !== 'object') continue
    if (node.type === 'each' && node.source?.kind === 'literal') add(node.source.value)
    if (node.type === 'component' && typeof node.component === 'string') {
      for (const value of Object.values(node.props ?? {})) if (value?.kind === 'literal') add(value.value)
      const component = Object.hasOwn(components, node.component) ? components[node.component] : undefined
      if (component && !seenComponents.has(node.component)) {
        seenComponents.add(node.component)
        for (const value of Object.values(component.defaults ?? {})) add(value)
        for (const variant of Object.values(component.variants ?? {})) for (const value of Object.values(variant.props ?? {})) add(value)
        stack.push(...nodesOf(component.tree))
      }
    }
    try {
      for (const [, children] of childLists(node)) stack.push(...children)
    } catch {
      // Not a node of the tree's shape: it has no children to look in.
    }
  }
  return [...found.values()]
}
