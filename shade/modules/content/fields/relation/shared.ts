import * as z from 'zod'
import { Id } from '../../../../kernel/common.ts'
import { REQUIRED, type BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface RelationField<N extends string = string> extends BaseField<N> {
  kind: 'relation'
  /** Slug of the related collection. */
  to: string
  /** Many-to-many (join table) instead of a single foreign key. */
  many?: boolean
}

/** One entry (`<name>_id`), or many through a join table (`<table>_<name>`: parent, position, `<target>_id`). */
export const relationField: SharedFieldType<RelationField> = {
  kind: 'relation',
  component: 'FieldRelation',
  joins: field => field.many ? field.to : null,
  schema: (field, { required }) => {
    if (!field.many) return { value: Id }
    let ids = z.array(Id).max(1000).refine(values => new Set(values).size === values.length, 'Duplicate ids')
    if (required) ids = ids.refine(values => values.length > 0, REQUIRED)
    return { value: ids, list: true }
  },
  plan: (field, { name, fieldPath, notNull, onMain, onDelete, column, child, tableName }) => {
    const references = { table: tableName(field.to), column: 'id' as const, onDelete }
    if (!field.many) {
      column({ name: `${name}_id`, fieldPath, type: { kind: 'uuid' }, notNull, references })
      return
    }
    const join = child('join')
    join.columns.push({ name: `${tableName(field.to)}_id`, fieldPath, type: { kind: 'uuid' }, notNull: onMain, references })
  },
  validate: (field, { label, problems, collections }) => {
    const target = collections.get(field.to)
    if (!target) problems.push(`${label}: relation to unknown collection "${field.to}"`)
    else if (target.singleton) problems.push(`${label}: singletons cannot be relation targets`)
  },
  emptyValue: field => field.many ? [] : null,
  cell: (_field, value, t) => Array.isArray(value) ? t('entries.values.linkedCount', { count: value.length }) : t('entries.values.linked')
}
