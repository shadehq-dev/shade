import type { ServerFieldType } from '../server-types'

export const urlServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
