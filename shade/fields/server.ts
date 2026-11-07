import type { FieldDescriptor, FieldKind, FieldOf } from './descriptor'
import { dateServer } from './date/server'
import { emailServer } from './email/server'
import { emailsServer } from './emails/server'
import { fileServer } from './file/server'
import { groupServer } from './group/server'
import { imageServer } from './image/server'
import { jsonServer } from './json/server'
import { linkServer } from './link/server'
import { numberServer } from './number/server'
import { relationServer } from './relation/server'
import { repeaterServer } from './repeater/server'
import { richtextServer } from './richtext/server'
import { selectServer } from './select/server'
import type { ServerFieldType } from './server-types'
import { slugServer } from './slug/server'
import { textServer } from './text/server'
import { textareaServer } from './textarea/server'
import { toggleServer } from './toggle/server'
import { treeServer } from './tree/server'
import { urlServer } from './url/server'

/** Every field type's server part, by kind. */
const SERVER_FIELD_TYPES: { readonly [K in FieldKind]: ServerFieldType<FieldOf<K>> } = {
  text: textServer,
  textarea: textareaServer,
  email: emailServer,
  emails: emailsServer,
  url: urlServer,
  slug: slugServer,
  number: numberServer,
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
  tree: treeServer,
  json: jsonServer
}

/** The server part of `field`'s type, without narrowing. */
export function serverFieldType(field: FieldDescriptor): ServerFieldType {
  return SERVER_FIELD_TYPES[field.kind] as unknown as ServerFieldType
}

export * from './server-types'
