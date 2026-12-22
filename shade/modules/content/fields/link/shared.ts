import { LinkValue } from '../values.ts'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface LinkField<N extends string = string> extends BaseField<N> {
  kind: 'link'
  /** Restrict to entries with an address (pages, item pages) or external URLs. Default both. */
  allow?: readonly ('entry' | 'url')[]
}

/** Six columns: kind (entry/url), the entry's collection and id (no foreign key), the URL, an anchor and "open in a new tab". */
export const linkField: SharedFieldType<LinkField> = {
  kind: 'link',
  component: 'FieldLink',
  translatable: false,
  schema: (field) => ({
    value: field.allow
      ? LinkValue.refine(link => field.allow!.includes(link.kind), {
          message: `This field only allows ${field.allow.join(' or ')} links`
        })
      : LinkValue
  }),
  plan: (_field, { name, fieldPath, notNull, onMain, column }) => {
    column({ name: `${name}_kind`, fieldPath, type: { kind: 'text' }, notNull, ...(onMain ? { allowedValues: ['entry', 'url'], linkKind: true } : {}) })
    column({ name: `${name}_collection`, fieldPath, type: { kind: 'text' }, notNull: false })
    column({ name: `${name}_entry_id`, fieldPath, type: { kind: 'uuid' }, notNull: false })
    column({ name: `${name}_url`, fieldPath, type: { kind: 'text' }, notNull: false })
    column({ name: `${name}_anchor`, fieldPath, type: { kind: 'text' }, notNull: false })
    column({ name: `${name}_new_tab`, fieldPath, type: { kind: 'boolean' }, notNull: true, default: 'false' })
  },
  emptyValue: () => null,
  cell: (_field, value, t) => {
    const link = value as { kind: string, url?: string }
    return link.kind === 'url' ? link.url ?? '—' : t('entries.values.entryLink')
  }
}
