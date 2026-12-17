import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { entityExportOf, entityExports } from '../../../../../kernel/entities/index.ts'
// The accounts' entities register themselves (RS5d).
import '../../../../../modules/accounts/accounts/server/entity-exports.ts'
import { entityLines, personalFilesOf } from '../../../../../features/instance-export/server/entities.ts'
import { accountCredentials, accountRoles, accounts, accountSessions } from '../../../../../modules/accounts/accounts/server/accounts.sql.ts'
import { insertAccounts } from '../../../../testing/accounts.ts'

/*
 * The accounts' entities in an instance's export (RS5d): the accounts, their roles, the organisations and their
 * members are written from their declarations, one file each, a page at a time by keyset — and never a password, session
 * or verification.
 */
describe('the accounts\' entities in the instance export (RS5d)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('registers the accounts, their roles, the organisations and their members', () => {
    expect(entityExports().map(({ entity }) => `${entity.module}/${entity.name}`)).toEqual([
      'accounts/account-roles',
      'accounts/accounts',
      'accounts/organisation-members',
      'accounts/organisations'
    ])
    // The personal fields are marked in the manifest, from the declarations.
    expect(personalFilesOf(entityExports())).toEqual([
      { path: 'entities/accounts/accounts.ndjson', fields: [{ name: 'email', kind: 'address' }, { name: 'name', kind: 'name' }] }
    ])
  })

  it('writes each account from its declaration, and never a password, session or link', async () => {
    const [ann] = await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann', createdAt: new Date('2026-01-02T03:04:05.000Z') }])
    await test.owner.insert(accountCredentials).values({ providerAccountId: ann!.id, accountId: ann!.id, providerId: 'credential', password: 'a-password-hash' })
    await test.owner.insert(accountRoles).values([
      { accountId: ann!.id, role: 'shop:customer' },
      { accountId: ann!.id, role: 'booking:staff', scopeTable: 'locations', scope: 'location-1' }
    ])
    await test.owner.insert(accountSessions).values({ accountId: ann!.id, token: 'session-token-1', expiresAt: new Date('2026-12-01T00:00:00.000Z') })

    const lines = []
    for await (const line of entityLines({ db: test.db }, entityExportOf('accounts', 'accounts')!)) lines.push(line)
    expect(lines).toEqual([{
      id: ann!.id,
      data: { email: 'ann@example.org', name: 'Ann' },
      createdAt: '2026-01-02T03:04:05.000Z',
      updatedAt: expect.any(String),
      createdBy: null,
      updatedBy: null,
      deletedAt: null
    }])
    const roles = []
    for await (const line of entityLines({ db: test.db }, entityExportOf('accounts', 'account-roles')!)) roles.push(line)
    // In the order Postgres keeps the rows (keyset): the order they were inserted.
    expect(roles.map(line => line.data)).toEqual([
      { account: ann!.id, role: 'shop:customer', scopeTable: null, scope: null },
      { account: ann!.id, role: 'booking:staff', scopeTable: 'locations', scope: 'location-1' }
    ])
    const text = JSON.stringify([...lines, ...roles])
    for (const secret of ['a-password-hash', 'session-token']) expect(text).not.toContain(secret)
  })

  it('reads every account in order, page after page', async () => {
    await test.owner.delete(accounts)
    const made = await test.owner.insert(accounts).values(Array.from({ length: 1001 }, (_, index) => ({ email: `account-${index}@example.org`, name: `Account ${index}` }))).returning({ id: accounts.id })
    const last = made.map(row => row.id).toSorted().at(-1)!
    await test.owner.insert(accountRoles).values({ accountId: last, role: 'shop:customer' })

    const lines = []
    for await (const line of entityLines({ db: test.db }, entityExportOf('accounts', 'accounts')!)) lines.push(line)
    expect(lines).toHaveLength(1001)
    expect([...lines.map(line => line.id)].sort()).toEqual(made.map(row => row.id).toSorted())
    const roles = []
    for await (const line of entityLines({ db: test.db }, entityExportOf('accounts', 'account-roles')!)) roles.push(line)
    expect(roles).toHaveLength(1)
    expect(roles[0]!.data).toEqual({ account: last, role: 'shop:customer', scopeTable: null, scope: null })
  })
})
