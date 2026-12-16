import type { BaseField } from '../base.ts'
import { mediaLike } from '../image/shared.ts'
import type { SharedFieldType } from '../types.ts'

export interface FileField<N extends string = string> extends BaseField<N> {
  kind: 'file'
  /** Allowed mime types or families, e.g. `['application/pdf']`. */
  accept?: readonly string[]
}

export const fileField: SharedFieldType<FileField> = {
  kind: 'file',
  component: 'FieldFile',
  ...mediaLike
}
