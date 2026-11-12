import type { MoneyField } from './shared.ts'
import type { ServerFieldType } from '../server-types.ts'
import { columnRange } from '../number/shared.ts'

/** Cents in an `integer` column, as a number field without decimals. */
export const moneyServer: ServerFieldType<MoneyField> = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value === null || value === undefined ? null : value }),
  fromColumns: (_field, row, { prop }) => {
    const value = row[prop()]
    return value === null || value === undefined ? null : Number(value)
  },
  filter: () => ({ type: 'number', numeric: false, range: { ...columnRange(), integer: true } })
}
