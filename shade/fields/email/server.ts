import { textAsWritten, type ServerFieldType } from '../server-types.ts'

export const emailServer: ServerFieldType = {
  filter: () => ({ type: 'text' }),
  fromText: textAsWritten
}
