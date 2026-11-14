import { textAsWritten, type ServerFieldType } from '../server-types.ts'

export const selectServer: ServerFieldType = {
  filter: () => ({ type: 'text' }),
  fromText: textAsWritten
}
