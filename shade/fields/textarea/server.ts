import { textAsWritten, writtenAsText, type ServerFieldType } from '../server-types.ts'

export const textareaServer: ServerFieldType = {
  filter: () => ({ type: 'text' }),
  fromText: textAsWritten,
  toText: writtenAsText
}
