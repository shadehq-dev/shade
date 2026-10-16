import { and, isNotNull, isNull, lt } from 'drizzle-orm'
import { tables } from '../../../platform/db'
import { registerRetention } from '../../retention/server'

/*
 * How long payments are kept (decisions 0026, 0027). Registered by payments itself (cleanup step 5), so retention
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
  purge: async (db, before) => (await db.delete(tables.payments).where(and(isNotNull(tables.payments.paidAt), lt(tables.payments.createdAt, before))).returning({ id: tables.payments.id })).length
})

registerRetention({
  key: 'unpaid-payments',
  label: 'retention.kinds.unpaidPayments',
  help: 'retention.kinds.unpaidPaymentsHelp',
  defaultDays: 90,
  minDays: 30,
  purge: async (db, before) => (await db.delete(tables.payments).where(and(isNull(tables.payments.paidAt), lt(tables.payments.createdAt, before))).returning({ id: tables.payments.id })).length
})
