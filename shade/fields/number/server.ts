import { columnRange, type NumberField } from './shared.ts'
import type { ServerFieldType } from '../server-types.ts'

/** `numeric` columns (with decimals) travel as strings in the driver; integers as numbers. */
export const numberServer: ServerFieldType<NumberField> = {
  toColumns: (field, value, { prop }) => ({ [prop()]: value === null || value === undefined ? null : field.decimals ? String(value) : value }),
  fromColumns: (_field, row, { prop }) => {
    const value = row[prop()]
    return value === null || value === undefined ? null : Number(value)
  },
  filter: field => ({ type: 'number', numeric: !!field.decimals, range: { ...columnRange(field.decimals), integer: !field.decimals } })
}
