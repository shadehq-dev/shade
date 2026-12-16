import { defineEntity, validateEntities, type EntityField } from '../../../kernel/entities/index.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import { recordService, registerEntityService } from '../../entries/server/entities.ts'
import { contacts } from './contacts.sql.ts'

/*
 * The contacts as a record entity (RS5i): declared on the existing hand-written table — no column changes, so
 * `pnpm db:generate` writes nothing — and served by the generated record service at the People screen's own path
 * (`/api/contacts`, kept): its list with `search` over the address, and one contact. The address is the personal field
 * (RS5g's index keys on it) and carries the table's unique index, as declared.
 *
 * The verbs all map to the screen's permission `private.read` (admin-only, never a token): creating, editing and
 * deleting a contact from a screen is after 0.1.0, and modules keep their own writes (`findOrAddContact`, sign-in).
 */

export const contactsEntity = defineEntity({
  name: 'contacts',
  module: 'contacts',
  label: { singular: 'Contact', plural: 'Contacts' },
  behaviour: 'record',
  fields: [
    { kind: 'email', name: 'email', label: 'Email address', personal: 'address', unique: true },
    { kind: 'date', name: 'confirmedAt', label: 'Confirmed at', time: true },
    { kind: 'text', name: 'language', label: 'Language', maxLength: 35 },
    { kind: 'text', name: 'account', label: 'Account', refersTo: 'accounts' }
  ] as unknown as EntityField[],
  permissions: { read: 'private.read', create: 'private.read', update: 'private.read', delete: 'private.read' },
  routes: { path: 'contacts' }
})

validateEntities([contactsEntity])

registerEntityService(contactsEntity, recordService(contactsEntity, { table: contacts, data: moduleData('contacts') }))
