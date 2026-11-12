import * as z from 'zod'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'
import { columnRange } from '../number/shared.ts'

/**
 * An amount of money in euros (UI review 5e), kept as a whole number of cents: `1250` is € 12,50. The admin shows and
 * takes euros, with the admin language's decimal sign; the value, the column and the API stay cents. Euros only.
 */
export interface MoneyField<N extends string = string> extends BaseField<N> {
  kind: 'money'
  /** The lowest amount, in cents. */
  min?: number
  /** The highest amount, in cents. */
  max?: number
}

/** The conventions an amount is written in per admin language: English the European way (`€12.50`), as dates are. */
const moneyLocale = (locale: string) => (locale === 'en' ? 'en-GB' : locale)

/** `cents` as euros in `locale`: `formatMoney(1250, 'nl')` is "€ 12,50". */
export function formatMoney(cents: number, locale: string): string {
  return new Intl.NumberFormat(moneyLocale(locale), { style: 'currency', currency: 'EUR' }).format(cents / 100)
}

/** Euros typed in the admin to cents, rounded to the cent; null stays null. */
export const toCents = (euros: number | null | undefined): number | null => (euros === null || euros === undefined || Number.isNaN(euros) ? null : Math.round(euros * 100))
/** Cents to euros for an input; null stays null. */
export const toEuros = (cents: number | null | undefined): number | null => (cents === null || cents === undefined ? null : cents / 100)

export const moneyField: SharedFieldType<MoneyField> = {
  kind: 'money',
  component: 'FieldMoney',
  scalar: true,
  schema: (field) => {
    const range = columnRange()
    let schema = z.number().int().min(range.min).max(range.max)
    if (field.min !== undefined) schema = schema.min(field.min)
    if (field.max !== undefined) schema = schema.max(field.max)
    return { value: schema }
  },
  plan: (_field, { scalar }) => scalar({ kind: 'integer' }),
  emptyValue: () => null,
  cell: (_field, value, _t, locale = 'en') => formatMoney(Number(value), locale)
}
