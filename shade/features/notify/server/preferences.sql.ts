import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * The channels each account chose for their notifications (decision 0049 point 9.6): one row per account and channel, and
 * choosing a channel is the person's opt-in to it, kept with its time. No rows: email only. Kept by account id
 * without a foreign key, as kv's keys of an account: found, exported and erased with the person and deleted with their
 * account through privacy's account data (`registerAccountData`, decision 0018 point 3).
 */
export const notifyChannelChoices = pgTable('notify_channel_choices', {
  accountId: uuid('account_id').notNull(),
  channel: text('channel').notNull(),
  /** When the account chose it: their opt-in. */
  chosenAt: timestamp('chosen_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.accountId, t.channel] })
])
