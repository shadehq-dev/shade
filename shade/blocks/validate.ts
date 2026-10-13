import { bindingFits, BlockTree, isBinding, type BlockNode } from './types'
import type { FieldDescriptor } from '../features/entries/shared/fields'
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
 * 1. **Structure** — `BlockTree.safeParse(input)` from @shadecms/schema (ids, type names, props is an object).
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
