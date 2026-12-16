import { Slug } from '../../../../kernel/common.ts'
import { REQUIRED, type BaseField } from '../base.ts'
import { textLike } from '../text/shared.ts'
import type { SharedFieldType } from '../types.ts'

export interface SlugField<N extends string = string> extends BaseField<N> {
  kind: 'slug'
  /** Field the admin derives the slug from until it is edited by hand, e.g. `title`. */
  from?: string
  /** A required slug may still be empty (the pages' home page). Otherwise a required slug must not be empty. */
  allowEmpty?: boolean
}

export const slugField: SharedFieldType<SlugField> = {
  kind: 'slug',
  component: 'FieldText',
  ...textLike,
  slugSource: true,
  translatable: true,
  schema: (field, { required }) => ({ value: required && !field.allowEmpty ? Slug.refine(value => value.length >= 1, REQUIRED) : Slug }),
  emptyValue: () => ''
}
