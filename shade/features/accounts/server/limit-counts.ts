import { count } from 'drizzle-orm'
import { registerUsageCount } from '../../../modules/operations/limits/server/index.ts'
import { accounts } from './accounts.sql.ts'
import { own } from './data.ts'

/** What counts toward the accounts limit (decision 0004 point 15): every account. */
registerUsageCount('accounts', 'accounts', own(async (db) => {
  const [row] = await db.select({ value: count() }).from(accounts)
  return row?.value ?? 0
}))
