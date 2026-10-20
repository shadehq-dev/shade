import { inputProblem, validateTree, type IssueCode, type NodeTree, type TreeIssue } from '@shadestack/tree'
import { bindingFits, BlockTree, isBinding, type BlockNode } from './types'
import { BLOCK_SLOT, blockPath, toBlockTree, toNodeTree, type FieldDescriptor } from '../fields'
import { blockTreeRules } from './components'
import type { ValidationIssue } from '../platform/common'
import type { BlockDefinition } from './define'
import { nestingProblem } from './nesting'
import { getBlock } from './registry'
import { withItemIds } from './tree/utils'

export type ValidateBlockTreeResult
  = | { ok: true, tree: BlockTree }
    | { ok: false, issues: ValidationIssue[] }

export interface ValidateBlockTreeOptions {
  /** Maximum nesting depth (0 = top level). Default 3. */
  maxDepth?: number
  /** Maximum total number of blocks in the tree. Default 500. */
  maxBlocks?: number
  /**
   * Field names of a data source's items, for checking bindings inside data blocks (decision 0013). Returns
   * undefined for an unknown source (reported as an issue). Without it, bindings are only checked for placement.
   */
  sourceFields?: (source: string) => readonly { name: string, kind: string }[] | undefined
  /**
   * The data source of the whole tree: an item template page (decision 0013) binds its blocks to the item it is
   * built for, so bindings are allowed outside Lists too.
   */
  rootSource?: string
}

const DEFAULT_MAX_DEPTH = 3
const DEFAULT_MAX_BLOCKS = 500

/**
 * Validates untrusted content (from the editor, the API, or the AI) against the block registry.
 * Collects every issue instead of stopping at the first. Never trust input: this is the
 * gate before anything is written to `page_versions`.
 *
 * Checks, in order:
 * 1. **Structure** — `BlockTree.safeParse(input)` from `blocks/types.ts` (ids, type names, props is an object).
 *    On failure, return those issues immediately; later checks assume the shape.
 * 2. **Unique ids** — every `id` appears once across the whole tree (including children).
 * 3. **Known types** — `getBlock(node.type)` exists. Unknown types are an issue, not silently dropped.
 * 4. **Allowed variant** — `variant` is omitted (→ set to `defaultVariant` in the output) or one of `variants[].value`.
 * 5. **Props schema** — `definition.props.safeParse(node.props)`; each Zod issue maps to a path
 *    under the block, e.g. `2.children.0.props.headline`. The parsed output (defaults applied,
 *    strings trimmed) is used in the returned tree.
 * 5b. **Bindings** (`{ bind: 'title' }`) only inside a data block (`itemTemplate`) or anywhere in an item template
 *    page (`rootSource`), to a field its source's items have (`sourceFields`); the prop is validated with the
 *    block's default value in its place.
 * 6. **Nesting rules** (`definition.nesting`, shared with `canContain` through `nestingProblem`):
 *    accepts, allowedParents, allowTopLevel, noSelfNesting, min/maxChildren and `childrenPerVariant`,
 *    depth ≤ `maxDepth`, total count ≤ `maxBlocks`.
 *
 * Issue paths are dotted, starting at the tree index (`0.props.title`); messages are human-readable
 * and name the block type (`Hero: Headline is required`), because the AI reads them too.
 *
 * @returns `{ ok: true, tree }` with normalised props and variants, or `{ ok: false, issues }`.
 */
export function validateBlockTree(input: unknown, options: ValidateBlockTreeOptions = {}): ValidateBlockTreeResult {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
  const maxBlocks = options.maxBlocks ?? DEFAULT_MAX_BLOCKS

  // 1. Structure.
  const parsed = BlockTree.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map(issue => ({ path: issue.path.map(String).join('.'), message: issue.message }))
    }
  }

  const issues: ValidationIssue[] = []
  const seenIds = new Map<string, string>()
  let count = 0

  /** The nearest data block's source above the nodes being visited, or null outside data blocks. */
  type Template = { source: string } | null

  const visit = (nodes: BlockNode[], parentType: string | null, ancestors: string[], depth: number, basePath: string, template: Template = null): BlockNode[] =>
    nodes.map((node, index) => {
      const path = basePath ? `${basePath}.${index}` : String(index)
      count++

      // 2. Unique ids.
      const firstPath = seenIds.get(node.id)
      if (firstPath !== undefined) {
        issues.push({ path: `${path}.id`, message: `Duplicate block id "${node.id}" (also used at ${firstPath})` })
      } else {
        seenIds.set(node.id, path)
      }

      // 3. Known types. Children of unknown blocks are still walked for ids and their own types.
      const definition = getBlock(node.type)
      if (!definition) {
        issues.push({ path: `${path}.type`, message: `Unknown block type "${node.type}"` })
        const children = node.children ? visit(node.children, node.type, [...ancestors, node.type], depth + 1, `${path}.children`, template) : undefined
        return { ...node, ...(children ? { children } : {}) }
      }
      const label = definition.label

      if (depth > maxDepth) {
        issues.push({ path, message: `${label}: blocks may be nested at most ${maxDepth} levels deep` })
      }

      // 6a. Placement under the parent.
      // (Under an unknown parent the parent itself is already reported.)
      const placement = parentType === null || getBlock(parentType) ? nestingProblem(parentType, node.type, ancestors) : null
      if (placement) issues.push({ path, message: placement })

      // 4. Variant.
      const variant = node.variant ?? definition.defaultVariant
      if (!definition.variants.some(v => v.value === variant)) {
        const allowed = definition.variants.map(v => `"${v.value}"`).join(', ')
        issues.push({ path: `${path}.variant`, message: `${label}: unknown variant "${variant}" (allowed: ${allowed})` })
      }

      // 5b. Bindings: checked here, then validated as the block's default value.
      const bound: Record<string, unknown> = {}
      const propsToCheck = { ...node.props }
      for (const [name, value] of Object.entries(node.props)) {
        if (!isBinding(value)) continue
        bound[name] = value
        propsToCheck[name] = (definition.defaultProps as Record<string, unknown>)[name]
        const field = fieldLabels(definition.fields, [name]) || name
        if (!template) {
          issues.push({ path: `${path}.props.${name}`, message: `${label}: ${field} can only show an item field inside a List` })
          continue
        }
        if (!template.source) {
          issues.push({ path: `${path}.props.${name}`, message: `${label}: choose the list's data first, then what ${field} shows` })
          continue
        }
        const fields = options.sourceFields?.(template.source)
        const shown = fields?.find(candidate => candidate.name === value.bind)
        const target = definition.fields.find(candidate => candidate.name === name)
        if (options.sourceFields && fields === undefined) issues.push({ path: `${path}.props.${name}`, message: `${label}: the list's data source "${template.source}" does not exist` })
        else if (fields && !shown) issues.push({ path: `${path}.props.${name}`, message: `${label}: ${field} shows "${value.bind}", which the list's items do not have` })
        // The item field must fit the block field (an image shows an image, a text field anything that reads as text).
        else if (shown && target && !bindingFits(target.kind, shown.kind)) issues.push({ path: `${path}.props.${name}`, message: `${label}: ${field} cannot show "${value.bind}", a field of kind ${shown.kind}` })
      }

      // 5. Props.
      const props = definition.props.safeParse(propsToCheck)
      if (!props.success) {
        for (const issue of props.error.issues) {
          issues.push({
            path: [path, 'props', ...issue.path.map(String)].join('.'),
            message: propsMessage(definition, node.props, issue.path, issue.message)
          })
        }
      }

      // 6b. Children.
      const children = node.children ?? []
      const rules = definition.nesting ?? {}
      const acceptsChildren = rules.accepts === '*' || (rules.accepts?.length ?? 0) > 0
      if (!acceptsChildren) {
        if (children.length > 0) issues.push({ path: `${path}.children`, message: `${label} cannot contain other blocks` })
      } else {
        const exact = rules.childrenPerVariant?.[variant]
        if (exact !== undefined && children.length !== exact) {
          issues.push({ path: `${path}.children`, message: `${label} (${variant}) must have exactly ${exact} child blocks, not ${children.length}` })
        }
        if (rules.minChildren !== undefined && children.length < rules.minChildren) {
          issues.push({ path: `${path}.children`, message: `${label} needs at least ${rules.minChildren} child blocks` })
        }
        if (rules.maxChildren !== undefined && children.length > rules.maxChildren) {
          issues.push({ path: `${path}.children`, message: `${label} may contain at most ${rules.maxChildren} child blocks` })
        }
      }
      const childTemplate: Template = definition.itemTemplate ? { source: typeof node.props.source === 'string' ? node.props.source : '' } : template
      const normalizedChildren = children.length
        ? visit(children, node.type, parentType === null ? [] : [...ancestors, parentType], depth + 1, `${path}.children`, childTemplate)
        : undefined

      // Items of repeater props get an id where they have none (older content, AI tools); translations attach to it.
      const out: BlockNode = { id: node.id, type: node.type, variant, props: props.success ? withItemIds(node.type, { ...props.data, ...bound }) : node.props }
      if (acceptsChildren) out.children = normalizedChildren ?? []
      return out
    })

  const tree = visit(parsed.data, null, [], 0, '', options.rootSource ? { source: options.rootSource } : null)

  if (count > maxBlocks) {
    issues.unshift({ path: '', message: `A page may contain at most ${maxBlocks} blocks, this one has ${count}` })
  }
  return issues.length ? { ok: false, issues } : { ok: true, tree }
}

/** `Hero: Headline is required`, `FAQ: Questions › 2 › Answer: Too long`. */
function propsMessage(definition: BlockDefinition, props: Record<string, unknown>, path: PropertyKey[], message: string): string {
  const where = fieldLabels(definition.fields, path)
  // Absent values and `requiredText`'s empty-string message both read as "is required".
  const missing = path.length > 0 && (valueAt(props, path) === undefined || message === 'Required')
  if (missing) return `${definition.label}: ${where} is required`
  return where ? `${definition.label}: ${where}: ${message}` : `${definition.label}: ${message}`
}

/** Human names for a props path, following repeater and group fields; unknown segments are shown as-is. */
function fieldLabels(fields: readonly FieldDescriptor[], path: PropertyKey[]): string {
  const parts: string[] = []
  let current: readonly FieldDescriptor[] | undefined = fields
  for (const segment of path) {
    if (typeof segment === 'number') {
      parts.push(String(segment + 1))
      continue
    }
    const field: FieldDescriptor | undefined = current?.find(f => f.name === segment)
    parts.push(field?.label ?? String(segment))
    current = field && 'fields' in field ? field.fields : undefined
  }
  return parts.join(' › ')
}

function valueAt(value: unknown, path: PropertyKey[]): unknown {
  let current = value
  for (const segment of path) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<PropertyKey, unknown>)[segment]
  }
  return current
}

export type ValidateBlocksResult
  = | { ok: true, tree: NodeTree }
    | { ok: false, issues: ValidationIssue[] }

/** Issues of `validateTree` that mean the input isn't a tree to check further: its shape, size, version or ids. */
const STRUCTURAL: ReadonlySet<IssueCode> = new Set(['structure', 'version', 'too-large', 'too-deep', 'duplicate-id'])

const inBlockView = (issues: readonly TreeIssue[]): ValidationIssue[] => issues.map(issue => ({ path: blockPath(issue.path), message: issue.message }))

/**
 * What a blocks field's node tree may hold until website editing comes (platform plan step 7, editor plan C9): blocks
 * only, the block profile of decision 0058. Every node a component naming a registered block type (`validateTree`
 * checks the name), its props literal values, its child blocks in the slot `children`, no style classes and no locks.
 * So the block view (`toBlockTree`) holds exactly what is stored, and the site renders it as before.
 */
export function blockProfileIssues(tree: NodeTree): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const stack = tree.nodes.map((node, index) => ({ node, path: `nodes.${index}` })).reverse()
  while (stack.length) {
    const { node, path } = stack.pop()!
    const at = blockPath(path)
    if (node.type !== 'component') {
      issues.push({ path: at, message: `A ${node.type} node cannot stand in a blocks field yet: it holds blocks only until website editing comes (platform plan step 7)` })
      continue
    }
    for (const [name, value] of Object.entries(node.props ?? {})) {
      if (value.kind !== 'literal') issues.push({ path: `${at}.props.${name}`, message: `${node.component}: a block's props are values, not bindings` })
    }
    if (node.classes) issues.push({ path: `${at}.classes`, message: `${node.component}: blocks have no style classes` })
    if (node.locks) issues.push({ path: `${at}.locks`, message: `${node.component}: blocks have no locks` })
    const slots = Object.entries(node.slots ?? {})
    for (const [name] of slots) {
      if (name !== BLOCK_SLOT) issues.push({ path: `${at}.slots.${name}`, message: `${node.component}: blocks hold their child blocks in the slot ${BLOCK_SLOT} only` })
    }
    const children = node.slots && Object.hasOwn(node.slots, BLOCK_SLOT) ? node.slots[BLOCK_SLOT]! : []
    for (let index = children.length - 1; index >= 0; index--) stack.push({ node: children[index]!, path: `${path}.slots.${BLOCK_SLOT}.${index}` })
  }
  return issues
}

/**
 * Validates a blocks field's value (decision 0058): the gate before it is stored. It takes a node tree, or an old
 * block tree (a list, from a caller still sending the old form), which is converted first. Checks, in order:
 * 1. **The node tree's gate**, `@shadestack/tree`'s `validateTree` with the registry's node types (`blockTreeRules`):
 *    size and depth on the raw input, no `__proto__` keys, the strict shapes, unique ids, known components, props and
 *    slots, variants. Without an `embeds` permission or an expression checker, every embed and binding is refused.
 * 2. **The block profile** (`blockProfileIssues`): blocks only.
 * 3. **The blocks' own rules** (`validateBlockTree`, on the block view): props through each block's Zod schema
 *    (normalised), bindings in data blocks, the nesting rules, at most 500 blocks and 3 levels.
 * Issues the blocks' rules word better (an unknown block type, a prop it refuses) are reported in their words; the
 * tree's are reported when the blocks' rules found nothing. Issue paths are block paths (`0.children.1.props.title`),
 * which the old editors place on their fields.
 *
 * @returns the normalised node tree (defaults applied, variants set, repeater items with ids), or every issue.
 */
export function validateBlocksValue(input: unknown, options: ValidateBlockTreeOptions = {}): ValidateBlocksResult {
  let candidate: unknown = input
  if (Array.isArray(input)) {
    const raw = inputProblem(input)
    if (raw) return { ok: false, issues: [{ path: '', message: raw.message }] }
    const parsed = BlockTree.safeParse(input)
    if (!parsed.success) return { ok: false, issues: parsed.error.issues.map(issue => ({ path: issue.path.map(String).join('.'), message: issue.message })) }
    candidate = toNodeTree(parsed.data)
  }

  // 1. The node tree's gate.
  const checked = validateTree(candidate, blockTreeRules())
  if (!checked.ok && checked.issues.some(issue => STRUCTURAL.has(issue.code))) return { ok: false, issues: inBlockView(checked.issues) }
  // The strict shape held (a structural issue would have been reported), so this is a tree.
  const tree = checked.ok ? checked.tree : candidate as NodeTree

  // 2. Blocks only. What the tree's own gate found besides (a script tag, a binding without a checker) goes with it.
  const profile = blockProfileIssues(tree)
  if (profile.length) return { ok: false, issues: [...profile, ...(checked.ok ? [] : inBlockView(checked.issues))] }

  // 3. The blocks' own rules.
  const result = validateBlockTree(toBlockTree(tree), options)
  if (!result.ok) return result
  if (!checked.ok) return { ok: false, issues: inBlockView(checked.issues) }
  return { ok: true, tree: toNodeTree(result.tree) }
}
