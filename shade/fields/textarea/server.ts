import { textAsWritten, type ServerFieldType } from '../server-types.ts'

export const textareaServer: ServerFieldType = {
  filter: () => ({ type: 'text' }),
  fromText: textAsWritten
}
