import type { DateField } from './shared.ts'
import type { ServerFieldType } from '../server-types.ts'

/** Dates stay `YYYY-MM-DD` strings; date-times are `Date`s in the driver and ISO strings in data. */
export const dateServer: ServerFieldType<DateField> = {
  toColumns: (field, value, { prop }) => ({ [prop()]: value === null || value === undefined ? null : field.time ? new Date(value as string) : value }),
  fromColumns: (_field, row, { prop }) => {
    const value = row[prop()]
    return value instanceof Date ? value.toISOString() : value ?? null
  },
  filter: field => ({ type: field.time ? 'datetime' : 'date' }),
  // As the API takes it: `2026-11-14`, or an ISO date and time with its offset.
  fromText: () => text => text.trim(),
  toText: () => value => String(value)
}
