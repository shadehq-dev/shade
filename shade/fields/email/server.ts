import type { ServerFieldType } from '../server-types'

export const emailServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
