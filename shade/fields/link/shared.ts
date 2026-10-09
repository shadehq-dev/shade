import { LinkValue } from '../../features/entries/shared/values'
import type { BaseField } from '../base'
import type { SharedFieldType } from '../types'

export interface LinkField<N extends string = string> extends BaseField<N> {
  kind: 'link'
  /** Restrict to internal pages or external URLs. Default both. */
  allow?: readonly ('page' | 'url')[]
}

/** Five columns: kind (page/url), the page, the URL, an anchor and "open in a new tab". */
export const linkField: SharedFieldType<LinkField> = {
  kind: 'link',
  component: 'FieldLink',
  translatable: false,
  schema: () => ({ value: LinkValue }),
  plan: (_field, { name, fieldPath, notNull, onMain, onDelete, column, tableName }) => {
    column({ name: `${name}_kind`, fieldPath, type: { kind: 'text' }, notNull, ...(onMain ? { allowedValues: ['page', 'url'], linkKind: true } : {}) })
    column({ name: `${name}_page_id`, fieldPath, type: { kind: 'uuid' }, notNull: false, references: { table: tableName('pages'), column: 'id', onDelete } })
    column({ name: `${name}_url`, fieldPath, type: { kind: 'text' }, notNull: false })
    column({ name: `${name}_anchor`, fieldPath, type: { kind: 'text' }, notNull: false })
    column({ name: `${name}_new_tab`, fieldPath, type: { kind: 'boolean' }, notNull: true, default: 'false' })
  },
  emptyValue: () => null,
  cell: (_field, value, t) => {
    const link = value as { kind: string, url?: string }
    return link.kind === 'url' ? link.url ?? '—' : t('entries.values.pageLink')
  }
}
