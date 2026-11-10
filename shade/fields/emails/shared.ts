import * as z from 'zod'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

/**
 * A list of email addresses (the review's plugins 4): who a plugin notifies, the addresses a form's submissions go to.
 * Each is checked, trimmed and lowercased; the same address twice is kept once. Stored as one JSON list.
 */
export interface EmailsField<N extends string = string> extends BaseField<N> {
  kind: 'emails'
  /** At most this many addresses (default 20, at most 100). */
  max?: number
}

/** At most this many addresses unless the field says fewer. */
export const EMAILS_DEFAULT_MAX = 20

/** The addresses as they are kept: trimmed, lowercased, each once, in the order given. */
export const emailsValue = (max: number) => z.array(z.string().trim().toLowerCase().pipe(z.email().max(254)))
  .transform(addresses => [...new Set(addresses)])
  .pipe(z.array(z.string()).max(max))

export const emailsField: SharedFieldType<EmailsField> = {
  kind: 'emails',
  component: 'FieldEmails',
  translatable: false,
  schema: (field, { required }) => {
    const value = emailsValue(Math.min(field.max ?? EMAILS_DEFAULT_MAX, 100))
    return { value: required ? value.pipe(z.array(z.string()).min(1, 'Add at least one address')) : value, list: true }
  },
  plan: (_field, { name, fieldPath, column }) => column({ name, fieldPath, type: { kind: 'jsonb', tsType: 'unknown' }, notNull: true, default: `'[]'::jsonb` }),
  validate: (field, { label, problems }) => {
    if (field.max !== undefined && (!Number.isInteger(field.max) || field.max < 1 || field.max > 100)) problems.push(`${label}: max is a whole number from 1 to 100`)
  },
  emptyValue: () => [],
  cell: (_field, value) => (Array.isArray(value) ? value.join(', ') : '')
}
