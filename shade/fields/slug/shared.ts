import { Slug } from '../../platform/common'
import type { BaseField } from '../base'
import { textLike } from '../text/shared'
import type { SharedFieldType } from '../types'

export interface SlugField<N extends string = string> extends BaseField<N> {
  kind: 'slug'
  /** Field the admin derives the slug from until it is edited by hand, e.g. `title`. */
  from?: string
}

export const slugField: SharedFieldType<SlugField> = {
  kind: 'slug',
  component: 'FieldText',
  ...textLike,
  slugSource: true,
  translatable: true,
  schema: () => ({ value: Slug }),
  emptyValue: () => ''
}
