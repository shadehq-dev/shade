import * as z from 'zod'
import type { BaseField } from '../base.ts'
import { textLike } from '../text/shared.ts'
import type { SharedFieldType } from '../types.ts'

export interface UrlField<N extends string = string> extends BaseField<N> {
  kind: 'url'
  /** Also accept site-relative paths (`/about`). Default false. */
  allowRelative?: boolean
}

const RELATIVE_PATH = /^\/[^\s]*$/

export const urlField: SharedFieldType<UrlField> = {
  kind: 'url',
  component: 'FieldText',
  ...textLike,
  translatable: false,
  schema: field => ({
    value: field.allowRelative
      ? z.union([z.url({ protocol: /^https?$/ }), z.string().regex(RELATIVE_PATH, 'Must be a URL or a path starting with /')])
      : z.url({ protocol: /^https?$/ })
  }),
  emptyValue: () => null
}
