import * as z from 'zod'
import type { BaseField } from '../base'
import { textLike } from '../text/shared'
import type { SharedFieldType } from '../types'

export interface EmailField<N extends string = string> extends BaseField<N> {
  kind: 'email'
}

export const emailField: SharedFieldType<EmailField> = {
  kind: 'email',
  component: 'FieldText',
  ...textLike,
  translatable: false,
  schema: () => ({ value: z.email().max(254) }),
  emptyValue: () => null
}
