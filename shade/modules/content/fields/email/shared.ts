import * as z from 'zod'
import type { BaseField } from '../base.ts'
import { textLike } from '../text/shared.ts'
import type { SharedFieldType } from '../types.ts'

export interface EmailField<N extends string = string> extends BaseField<N> {
  kind: 'email'
}

export const emailField: SharedFieldType<EmailField> = {
  kind: 'email',
  component: 'FieldText',
  ...textLike,
  translatable: false,
  schema: () => ({ value: z.string().trim().toLowerCase().pipe(z.email().max(254)) }),
  emptyValue: () => null
}
