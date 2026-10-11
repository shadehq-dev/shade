import type { ServerFieldType } from '../server-types'

export const textareaServer: ServerFieldType = {
  filter: () => ({ type: 'text' })
}
