import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { exportedUsers, type ExportedUser } from '../../../../features/users/server/export.ts'
import { userAccounts, userMemberships, users, userSessions } from '../../../../features/users/server/users.sql.ts'

/*
 * Users in an instance's export (decision 0003 point 11.2): an allow-list of what is exported, a page of 500 at a time.
 */
describe.skipIf(!TEST_DATABASE_URL)('users in the instance export', () => {
  let test: TestDatabase
  const all = async () => {
    const out: ExportedUser[] = []
    for await (const user of exportedUsers(test.db)) out.push(user)
    return out
  }

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('gives each user\'s name, address, roles and last activity, and never a password, session or link', async () => {
    const [ann] = await test.db.insert(users).values({ email: 'ann@example.org', name: 'Ann', emailVerified: true, createdAt: new Date('2026-01-02T03:04:05.000Z') }).returning()
    await test.db.insert(userAccounts).values({ userId: ann!.id, accountId: ann!.id, providerId: 'credential', password: 'a-password-hash' })
    await test.db.insert(userMemberships).values([
      { userId: ann!.id, role: 'shop:customer' },
      { userId: ann!.id, role: 'booking:staff', scopeTable: 'locations', scope: 'location-1' }
    ])
    const later = new Date('2026-11-14T10:00:00.000Z')
    await test.db.insert(userSessions).values([
      { userId: ann!.id, token: 'session-token-1', expiresAt: new Date('2026-12-01T00:00:00.000Z'), updatedAt: new Date('2026-11-01T10:00:00.000Z') },
      { userId: ann!.id, token: 'session-token-2', expiresAt: new Date('2026-12-01T00:00:00.000Z'), updatedAt: later }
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

  it('reads every user in order, page after page, each with only their own roles', async () => {
    await test.db.delete(users)
    const made = await test.db.insert(users).values(Array.from({ length: 1001 }, (_, index) => ({ email: `user-${index}@example.org`, name: `User ${index}` }))).returning({ id: users.id })
    const last = made.map(row => row.id).toSorted().at(-1)!
    await test.db.insert(userMemberships).values({ userId: last, role: 'shop:customer' })

    const exported = await all()
    expect(exported).toHaveLength(1001)
    expect(exported.map(user => user.id)).toEqual(made.map(row => row.id).toSorted())
    expect(exported.filter(user => user.roles.length).map(user => user.id)).toEqual([last])
    expect(exported.every(user => user.lastSeenAt === null && user.emailVerified === false)).toBe(true)
  })

  it('gives nothing for an instance without users', async () => {
    await test.db.delete(users)
    expect(await all()).toEqual([])
  })
})
