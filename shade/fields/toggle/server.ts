import type { ServerFieldType } from '../server-types.ts'

export const toggleServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value ?? false }),
  fromColumns: (_field, row, { prop }) => row[prop()] === true,
  filter: () => ({ type: 'boolean' }),
  fromText: () => (text) => {
    const word = text.trim().toLowerCase()
    return ['true', 'yes', 'ja', '1'].includes(word) ? true : ['false', 'no', 'nee', '0'].includes(word) ? false : text
  },
  toText: () => value => (value === true ? 'true' : 'false')
}
