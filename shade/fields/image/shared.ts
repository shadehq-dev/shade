import { ImageValue } from '../../features/entries/shared/values'
import type { BaseField } from '../base'
import type { PlanContext, SharedFieldType } from '../types'

export interface ImageField<N extends string = string> extends BaseField<N> {
  kind: 'image'
  /** Hint for the cropper/preview, e.g. `16/9`. */
  aspectRatio?: string
}

/** Table of the media library, which image and file columns reference. */
export const MEDIA_TABLE = 'media'

/** Image and file fields: one `<name>_id` column referencing the media library, `{ mediaId }` as value. */
export const mediaLike = {
  schema: () => ({ value: ImageValue.strict() }),
  plan: (_field: unknown, { name, fieldPath, notNull, onDelete, column }: PlanContext) => {
    column({ name: `${name}_id`, fieldPath, type: { kind: 'uuid' }, notNull, references: { table: MEDIA_TABLE, column: 'id', onDelete } })
  },
  emptyValue: () => null,
  cell: (_field: unknown, _value: unknown, t: (key: string) => string) => t('entries.values.attached')
}

export const imageField: SharedFieldType<ImageField> = {
  kind: 'image',
  component: 'FieldImage',
  ...mediaLike
}
