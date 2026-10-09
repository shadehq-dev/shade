import type { ServerFieldType } from '../server-types'

export const slugServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
