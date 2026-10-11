import { diffBlocks, type BlockChange } from '../../../blocks/tree/diff'
import type { BlockTree } from '../../../blocks/types'
import type { FieldDescriptor } from './fields'

/**
 * One difference between two versions of an entry. `labels` are the field labels from the collection root (a
 * group's fields: `['SEO', 'SEO title']`). A blocks field lists its block changes; any other field (a repeater, a
 * relation, a link…) is changed as a whole.
 */
export type FieldChange
  = | { kind: 'field', path: string[], labels: string[] }
    | { kind: 'blocks', path: string[], labels: string[], changes: BlockChange[] }

/**
 * What changed from `before` to `after`, field by field, in the order of the collection's fields (version history).
 * Groups are compared field by field; a missing value and `null` are the same. Keys that are not fields (system
 * values) are ignored.
 */
export function diffEntryData(
  fields: readonly FieldDescriptor[],
  before: Record<string, unknown>,
  after: Record<string, unknown>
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
        const blockChanges = diffBlocks(asTree(old), asTree(now))
        if (blockChanges.length) changes.push({ kind: 'blocks', path: at, labels: labelled, changes: blockChanges })
      } else if (stable(old) !== stable(now)) {
        changes.push({ kind: 'field', path: at, labels: labelled })
      }
    }
  }
  visit(fields, before, after, [], [])
  return changes
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const asTree = (value: unknown): BlockTree => Array.isArray(value) ? value as BlockTree : []

/** JSON with object keys sorted, so the same value compares equal whatever order its keys were read in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
    : inner)
}
