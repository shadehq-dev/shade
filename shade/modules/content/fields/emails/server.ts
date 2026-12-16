import type { ServerFieldType } from '../server-types.ts'

/** One jsonb list per field: an empty list when there is none. */
export const emailsServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: Array.isArray(value) ? value : [] }),
  fromColumns: (_field, row, { prop }) => (Array.isArray(row[prop()]) ? row[prop()] : [])
}
