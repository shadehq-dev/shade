import { eq, inArray } from 'drizzle-orm'
import { registerAccountDirectory, registerAccountTable } from '../../privacy/server'
import { visitors } from './visitors.sql'

/*
 * Visitors' accounts are people's own accounts (decision 0011): a plugin table referring to one (`visitorReference`)
 * holds that visitor's data, and the plugin loads only when its personal data covers the table. Loaded with every
 * manifest part (exports/manifest-parts.ts), so the check runs wherever plugins load.
 */
registerAccountTable(visitors)

// Where data kept by account id (kv's `forUser`, decision 0018) finds its accounts: by address for a person's export
// and erasure, and by id so nothing is kept for an account that does not exist.
const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
registerAccountDirectory({
  idsOf: async (db, email) => (await db.select({ id: visitors.id }).from(visitors).where(eq(visitors.email, email))).map(row => row.id),
  existing: async (db, ids) => {
    const valid = ids.filter(isUuid)
    return valid.length ? (await db.select({ id: visitors.id }).from(visitors).where(inArray(visitors.id, valid))).map(row => row.id) : []
  }
})
