import type { RelationField } from './shared.ts'
import type { ServerFieldType } from '../server-types.ts'

/** A single relation is the `<name>_id` column; many relations live in a join table, which the engine handles. */
export const relationServer: ServerFieldType<RelationField> = {
  toColumns: (field, value, { prop }) => field.many ? {} : { [prop('id')]: value ?? null },
  fromColumns: (_field, row, { prop }) => row[prop('id')] ?? null,
  filter: field => field.many ? null : { suffix: 'id', type: 'uuid' },
  references: (field, value, path, found) => {
    for (const [index, id] of (field.many ? (value as string[]) : [value as string]).entries()) {
      found.entries.push({ collection: field.to, id, path: field.many ? `${path}.${index}` : path })
    }
  },
  referrer: (field, target) => !field.many && field.to === target ? { suffix: 'id' } : null,
  // One entry's id, or its slug, which the import looks up; many only through JSON.
  fromText: field => field.many ? null : text => text.trim(),
  // The entry's id.
  toText: field => field.many ? null : value => String(value)
}
