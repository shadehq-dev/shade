import type { ServerFieldType } from '../server-types.ts'

export const selectServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
