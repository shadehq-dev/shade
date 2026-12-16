import { textAsWritten, writtenAsText, type ServerFieldType } from '../server-types.ts'

export const urlServer: ServerFieldType = {
  filter: () => ({ type: 'text' }),
  fromText: textAsWritten,
  toText: writtenAsText
}
