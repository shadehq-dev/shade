import type { ServerFieldType } from '../server-types'

export const selectServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
