import { SCHEMA_VERSION, summarizeChanges, type NodeTree, type TreeChange } from '@shadestack/tree'
import { asNodeTree, diffBlockNodes, type BlockChange } from '../../../blocks'
import type { FieldDescriptor } from '../../../fields'

/**
 * One difference between two versions of an entry. `labels` are the field labels from the collection root (a
 * group's fields: `['SEO', 'SEO title']`). A blocks field lists its block changes, a tree field its changes node by
 * node (`summarizeChanges`, editor plan C8, with `more` left out past its limit); any other field (a repeater, a
 * relation, a link…) is changed as a whole.
 */
export type FieldChange
  = | { kind: 'field', path: string[], labels: string[] }
    | { kind: 'blocks', path: string[], labels: string[], changes: BlockChange[] }
    | { kind: 'tree', path: string[], labels: string[], changes: TreeChange[], more: number }

/**
 * What changed from `before` to `after`, field by field, in the order of the collection's fields (version history).
 * Groups are compared field by field; a missing value and `null` are the same. Keys that are not fields (system
 * values) are ignored. A tree's words are shown in `locale` where it has them.
 */
export function diffEntryData(
  fields: readonly FieldDescriptor[],
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  locale?: string
): FieldChange[] {
  const changes: FieldChange[] = []
  const visit = (fields: readonly FieldDescriptor[], before: Record<string, unknown>, after: Record<string, unknown>, path: string[], labels: string[]) => {
    for (const field of fields) {
      const at = [...path, field.name]
      const labelled = [...labels, field.label]
      const old = before[field.name] ?? null
      const now = after[field.name] ?? null
      if (field.kind === 'group') {
        visit(field.fields, asRecord(old), asRecord(now), at, labelled)
      } else if (field.kind === 'blocks') {
        // Node by node (decision 0014), whichever form a version holds (one saved before the migration: a list).
        const blockChanges = diffBlockNodes(asNodeTree(old), asNodeTree(now))
        if (blockChanges.length) changes.push({ kind: 'blocks', path: at, labels: labelled, changes: blockChanges })
      } else if (field.kind === 'tree') {
        const { changes: treeChanges, more } = summarizeChanges(treeOf(old), treeOf(now), locale)
        if (treeChanges.length) changes.push({ kind: 'tree', path: at, labels: labelled, changes: treeChanges, more })
      } else if (stable(old) !== stable(now)) {
        changes.push({ kind: 'field', path: at, labels: labelled })
      }
    }
  }
  visit(fields, before, after, [], [])
  return changes
}

/** A tree field's value as a tree: an empty one for none. */
const treeOf = (value: unknown): NodeTree => (value && typeof value === 'object' && Array.isArray((value as NodeTree).nodes) ? value as NodeTree : { version: SCHEMA_VERSION, nodes: [] })

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** JSON with object keys sorted, so the same value compares equal whatever order its keys were read in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
    : inner)
}
