import type { ServerFieldType } from '../server-types.ts'

export const slugServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
