import { columnRange, type NumberField } from './shared.ts'
import type { ServerFieldType } from '../server-types.ts'

/** `numeric` columns (with decimals) travel as strings in the driver; integers as numbers. */
export const numberServer: ServerFieldType<NumberField> = {
  toColumns: (field, value, { prop }) => ({ [prop()]: value === null || value === undefined ? null : field.decimals ? String(value) : value }),
  fromColumns: (_field, row, { prop }) => {
    const value = row[prop()]
    return value === null || value === undefined ? null : Number(value)
  },
  filter: field => ({ type: 'number', numeric: !!field.decimals, range: { ...columnRange(field.decimals), integer: !field.decimals } }),
  fromText: () => numberFromText,
  toText: () => value => String(value)
}

/** A number written with a dot for decimals (`12.5`, `-3`); any other text as it is, for the schema to refuse. */
export function numberFromText(text: string): unknown {
  const trimmed = text.trim()
  return /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : text
}
