import type { FieldDescriptor } from '../../../fields/index.ts'
import type { FieldChange } from '../shared/diff.ts'
import { describeValueChanges } from './field-checks.ts'

/**
 * What changed from `before` to `after`, field by field, in the order of the collection's fields (version history,
 * reviews, AI changes). Groups are compared field by field; a missing value and `null` are the same. Keys that are not
 * fields (system values) are ignored. A json field whose check describes its changes lists them, with the value's words
 * in `locale` (`describeValueChanges`; none listed: nothing a person would see changed); any other field changes as a
 * whole.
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
        continue
      }
      if (stable(old) === stable(now)) continue
      const described = field.kind === 'json' ? describeValueChanges(field.check, old, now, locale) : null
      if (!described) changes.push({ kind: 'field', path: at, labels: labelled })
      else if (described.changes.length || described.more) changes.push({ kind: 'value', path: at, labels: labelled, ...described })
    }
  }
  visit(fields, before, after, [], [])
  return changes
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** JSON with object keys sorted, so the same value compares equal whatever order its keys were read in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
    : inner)
}
