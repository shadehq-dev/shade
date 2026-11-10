import * as z from 'zod'
import { REQUIRED, type BaseField } from '../base.ts'
import type { PlanContext, SharedFieldType } from '../types.ts'

export interface TextField<N extends string = string> extends BaseField<N> {
  kind: 'text'
  placeholder?: string
  maxLength?: number
}

/** Trimmed string with an optional maximum; empty fails when publishing a required field. */
export function textSchema(field: { maxLength?: number }, required: boolean): z.ZodType {
  let schema = z.string().trim()
  if (field.maxLength !== undefined) schema = schema.max(field.maxLength)
  if (required) schema = schema.refine(value => value.length >= 1, REQUIRED)
  return schema
}

/** Flags and the column shared by the text-like kinds (text, textarea, email, url, slug). */
export const textLike = {
  scalar: true,
  title: true,
  plan: (_field: unknown, { scalar }: PlanContext) => scalar({ kind: 'text' })
}

export const textField: SharedFieldType<TextField> = {
  kind: 'text',
  component: 'FieldText',
  ...textLike,
  slugSource: true,
  translatable: true,
  schema: (field, { required }) => ({ value: textSchema(field, required) }),
  emptyValue: () => ''
}
