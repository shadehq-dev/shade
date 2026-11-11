import { count } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { users } from './users.sql.ts'

/** What counts toward the users limit (decision 0045): every user account. */
registerUsageCount('users', 'users', async (db) => {
  const [row] = await db.select({ value: count() }).from(users)
  return row?.value ?? 0
})
