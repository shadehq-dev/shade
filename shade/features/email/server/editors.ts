import type { DbOrTx } from '../../../kernel/db/index.ts'

/*
 * What email asks of users without importing them (decision 0004; users registers at load): the admin language an
 * editor chose, so emails to the business are written in it. Until users registers, nobody has chosen one.
 */

export type EmailLanguage = 'en' | 'nl'

export interface EditorLanguages {
  /** The chosen language of each address that belongs to an editor who chose one, by lowercase address. */
  byEmail: (db: DbOrTx, emails: readonly string[]) => Promise<Map<string, EmailLanguage>>
  /** The chosen language of one editor, or null. */
  byId: (db: DbOrTx, id: string) => Promise<EmailLanguage | null>
  /** One active team member's own address, or null: where a test of an email's wording goes (decision 0010 point 30). */
  addressOf: (db: DbOrTx, id: string) => Promise<string | null>
}

let editors: EditorLanguages = { byEmail: async () => new Map(), byId: async () => null, addressOf: async () => null }

/** Users registers how editors' languages are found. */
export function setEditorLanguages(registered: EditorLanguages): void {
  editors = registered
}

export const editorLanguages = (): EditorLanguages => editors
