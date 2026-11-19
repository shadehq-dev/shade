import { createdAt, id, accountReference } from '@shadestack/plugin-sdk/server'
import { index, pgTable, text } from 'drizzle-orm/pg-core'

/** Notes that belong to an account: they go with the account. */
export const accountProbeNotes = pgTable('account_probe_notes', {
  id: id(),
  accountId: accountReference('account_id').notNull(),
  text: text('text').notNull(),
  createdAt: createdAt()
}, t => [
  index('account_probe_notes_account_id_idx').on(t.accountId)
])
