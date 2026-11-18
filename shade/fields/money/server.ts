import type { MoneyField } from './shared.ts'
import type { ServerFieldType } from '../server-types.ts'
import { columnRange } from '../number/shared.ts'
import { numberFromText } from '../number/server.ts'
import { toCents } from './shared.ts'

/** Cents in an `integer` column, as a number field without decimals. */
export const moneyServer: ServerFieldType<MoneyField> = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value === null || value === undefined ? null : value }),
  fromColumns: (_field, row, { prop }) => {
    const value = row[prop()]
    return value === null || value === undefined ? null : Number(value)
  },
  filter: () => ({ type: 'number', numeric: false, range: { ...columnRange(), integer: true } }),
  // A CSV cell is euros, as people write an amount (`12.50`); the value, as in JSON and the API, is cents.
  fromText: () => (text) => {
    const euros = numberFromText(text)
    return typeof euros === 'number' ? toCents(euros) : euros
  },
  // Cents written as euros with two decimals (`1250` → `12.50`), which `fromText` reads back.
  toText: () => value => (Number(value) / 100).toFixed(2)
}
