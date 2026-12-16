import type { FieldDescriptor, FieldKind, FieldOf } from '../descriptor.ts'
import { dateServer } from '../date/server.ts'
import { emailServer } from '../email/server.ts'
import { emailsServer } from '../emails/server.ts'
import { fileServer } from '../file/server.ts'
import { groupServer } from '../group/server.ts'
import { imageServer } from '../image/server.ts'
import { jsonServer } from '../json/server.ts'
import { linkServer } from '../link/server.ts'
import { numberServer } from '../number/server.ts'
import { moneyServer } from '../money/server.ts'
import { relationServer } from '../relation/server.ts'
import { repeaterServer } from '../repeater/server.ts'
import { richtextServer } from '../richtext/server.ts'
import { selectServer } from '../select/server.ts'
import type { ServerFieldType } from '../server-types.ts'
import { slugServer } from '../slug/server.ts'
import { textServer } from '../text/server.ts'
import { textareaServer } from '../textarea/server.ts'
import { toggleServer } from '../toggle/server.ts'
import { urlServer } from '../url/server.ts'

/** Every field type's server part, by kind. */
const SERVER_FIELD_TYPES: { readonly [K in FieldKind]: ServerFieldType<FieldOf<K>> } = {
  text: textServer,
  textarea: textareaServer,
  email: emailServer,
  emails: emailsServer,
  url: urlServer,
  slug: slugServer,
  number: numberServer,
  money: moneyServer,
  toggle: toggleServer,
  date: dateServer,
  select: selectServer,
  richtext: richtextServer,
  link: linkServer,
  image: imageServer,
  file: fileServer,
  relation: relationServer,
  group: groupServer,
  repeater: repeaterServer,
  json: jsonServer
}

/** The server part of `field`'s type, without narrowing. */
export function serverFieldType(field: FieldDescriptor): ServerFieldType {
  // Kept: the entry is the one for field's own kind, but TypeScript can't relate `field.kind` to the mapped type's entry.
  return SERVER_FIELD_TYPES[field.kind] as unknown as ServerFieldType
}

export * from '../server-types.ts'
