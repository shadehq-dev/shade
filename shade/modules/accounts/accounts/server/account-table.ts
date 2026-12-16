import { eq, inArray } from 'drizzle-orm'
import { registerAccountDirectory, registerAccountTable, registerOrganisationTable } from '../../../../features/privacy/server/index.ts'
import { organisations } from './organisations.sql.ts'
import { accounts } from './accounts.sql.ts'
import { own } from './data.ts'

/*
 * Accounts are people's own accounts (decision 0009): a module table referring to one (`accountReference`)
 * holds that account's data, and the module loads only when its personal data covers the table. Loaded with every
 * manifest part (exports/manifest-parts.ts), so the check runs wherever modules load.
 */
registerAccountTable(accounts)
// Organisations (decision 0009 point 27): a module table whose rows go with one is listed by a personal data source.
registerOrganisationTable(organisations)

// Where data kept by account id (kv's `forAccount`, decision 0017) finds its accounts: by address for a person's export
// and erasure, and by id so nothing is kept for an account that does not exist.
const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
registerAccountDirectory({
  idsOf: own(async (db, email) => (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email))).map(row => row.id)),
  existing: own(async (db, ids) => {
    const valid = ids.filter(isUuid)
    return valid.length ? (await db.select({ id: accounts.id }).from(accounts).where(inArray(accounts.id, valid))).map(row => row.id) : []
  })
})
