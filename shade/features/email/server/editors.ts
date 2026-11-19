import type { DbOrTx } from '../../../kernel/db/index.ts'

/*
 * What email asks of accounts without importing them (decision 0004; accounts registers at load): the admin language an
 * editor chose, so emails to the business are written in it. Until accounts registers, nobody has chosen one.
 */

/** A language tag (`nl`, `en`; an editor's admin language is one of those two, decision 0018). */
export type EmailLanguage = string

export interface EditorLanguages {
  /** The chosen language of each address that belongs to an editor who chose one, by lowercase address. */
  byEmail: (db: DbOrTx, emails: readonly string[]) => Promise<Map<string, EmailLanguage>>
  /** The chosen language of one editor, or null. */
  byId: (db: DbOrTx, id: string) => Promise<EmailLanguage | null>
  /** One active team member's own address, or null: where a test of an email's wording goes (decision 0010 point 30). */
  addressOf: (db: DbOrTx, id: string) => Promise<string | null>
}

let editors: EditorLanguages = { byEmail: async () => new Map(), byId: async () => null, addressOf: async () => null }

/** Accounts registers how editors' languages are found. */
export function setEditorLanguages(registered: EditorLanguages): void {
  editors = registered
}

export const editorLanguages = (): EditorLanguages => editors

/** The language each address that belongs to a contact with one stored was last used in (`nl`, `en-GB`), by lowercase address. */
export type ContactLanguages = (db: DbOrTx, emails: readonly string[]) => Promise<Map<string, EmailLanguage>>

let contacts: ContactLanguages = async () => new Map()

/** Contacts register how a contact's stored language is found (decision 0053 point 6), above email's layer. */
export function setContactLanguages(registered: ContactLanguages): void {
  contacts = registered
}

export const contactLanguages = (): ContactLanguages => contacts
