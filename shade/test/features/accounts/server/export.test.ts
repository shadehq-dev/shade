import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { exportedAccounts, type ExportedAccount } from '../../../../features/accounts/server/export.ts'
import { accountCredentials, accountRoles, accounts, accountSessions } from '../../../../features/accounts/server/accounts.sql.ts'
import { insertAccounts } from '../../../testing/accounts.ts'

/*
 * Accounts in an instance's export (decision 0007 point 11.2): an allow-list of what is exported, a page of 500 at a time.
 */
describe('accounts in the instance export', () => {
  let test: TestDatabase
  const all = async () => {
    const out: ExportedAccount[] = []
    for await (const account of exportedAccounts(test)) out.push(account)
    return out
  }

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('gives each account\'s name, address, roles and last activity, and never a password, session or link', async () => {
    const [ann] = await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann', createdAt: new Date('2026-01-02T03:04:05.000Z') }])
    await test.owner.insert(accountCredentials).values({ providerAccountId: ann!.id, accountId: ann!.id, providerId: 'credential', password: 'a-password-hash' })
    await test.owner.insert(accountRoles).values([
      { accountId: ann!.id, role: 'shop:customer' },
      { accountId: ann!.id, role: 'booking:staff', scopeTable: 'locations', scope: 'location-1' }
    ])
    const later = new Date('2026-11-14T10:00:00.000Z')
    await test.owner.insert(accountSessions).values([
      { accountId: ann!.id, token: 'session-token-1', expiresAt: new Date('2026-12-01T00:00:00.000Z'), updatedAt: new Date('2026-11-01T10:00:00.000Z') },
      { accountId: ann!.id, token: 'session-token-2', expiresAt: new Date('2026-12-01T00:00:00.000Z'), updatedAt: later }
    ])

    const exported = await all()
    expect(exported).toEqual([{
      id: ann!.id,
      name: 'Ann',
      email: 'ann@example.org',
      emailVerified: true,
      roles: [
        { role: 'booking:staff', scopeTable: 'locations', scope: 'location-1' },
        { role: 'shop:customer', scopeTable: null, scope: null }
      ],
      createdAt: '2026-01-02T03:04:05.000Z',
      lastSeenAt: later.toISOString()
    }])
    const text = JSON.stringify(exported)
    for (const secret of ['a-password-hash', 'session-token']) expect(text).not.toContain(secret)
  })

  it('reads every account in order, page after page, each with only their own roles', async () => {
    await test.owner.delete(accounts)
    const made = await test.owner.insert(accounts).values(Array.from({ length: 1001 }, (_, index) => ({ email: `account-${index}@example.org`, name: `Account ${index}` }))).returning({ id: accounts.id })
    const last = made.map(row => row.id).toSorted().at(-1)!
    await test.owner.insert(accountRoles).values({ accountId: last, role: 'shop:customer' })

    const exported = await all()
    expect(exported).toHaveLength(1001)
    expect(exported.map(account => account.id)).toEqual(made.map(row => row.id).toSorted())
    expect(exported.filter(account => account.roles.length).map(account => account.id)).toEqual([last])
    expect(exported.every(account => account.lastSeenAt === null && account.emailVerified === false)).toBe(true)
  })

  it('gives nothing for an instance without accounts', async () => {
    await test.owner.delete(accounts)
    expect(await all()).toEqual([])
  })
})
