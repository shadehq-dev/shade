import { and, isNotNull, isNull, lt } from 'drizzle-orm'
import { registerRetention } from '../../retention/server/index.ts'
import { payments as paymentsTable } from './payments.sql.ts'

/*
 * How long payments are kept (decision 0018). Registered by payments itself (cleanup step 5), so retention
 * never reads its table. A payment holds no address of its own: the plugin that took it keeps the customer.
 */

// Payments are bookkeeping records once paid: Dutch law keeps them seven years (like the shop's orders). A payment
// that was never paid is no record of anything and goes much sooner (decision 27).
registerRetention({
  key: 'payments',
  label: 'retention.kinds.payments',
  help: 'retention.kinds.paymentsHelp',
  defaultDays: 2557,
  minDays: 2557,
  purge: async (db, before) => (await db.delete(paymentsTable).where(and(isNotNull(paymentsTable.paidAt), lt(paymentsTable.createdAt, before))).returning({ id: paymentsTable.id })).length
})

registerRetention({
  key: 'unpaid-payments',
  label: 'retention.kinds.unpaidPayments',
  help: 'retention.kinds.unpaidPaymentsHelp',
  defaultDays: 90,
  minDays: 30,
  purge: async (db, before) => (await db.delete(paymentsTable).where(and(isNull(paymentsTable.paidAt), lt(paymentsTable.createdAt, before))).returning({ id: paymentsTable.id })).length
})
