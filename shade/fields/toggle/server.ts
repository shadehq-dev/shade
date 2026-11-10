import type { ServerFieldType } from '../server-types.ts'

export const toggleServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value ?? false }),
  fromColumns: (_field, row, { prop }) => row[prop()] === true,
  filter: () => ({ type: 'boolean' })
}
