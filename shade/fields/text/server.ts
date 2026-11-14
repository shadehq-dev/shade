import { textAsWritten, type ServerFieldType } from '../server-types.ts'

export const textServer: ServerFieldType = {
  filter: () => ({ type: 'text' }),
  fromText: textAsWritten
}
