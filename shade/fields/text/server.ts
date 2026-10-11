import type { ServerFieldType } from '../server-types'

export const textServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
