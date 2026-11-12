// Every part registers what it keeps (cleanup step 5), loaded by its service in the API.
import '../../../../features/email/server/kept-data.ts'
import '../../../../features/forms/server/kept-data.ts'
import '../../../../features/team/server/kept-data.ts'
import '../../../../features/users/server/kept-data.ts'
import '../../../../features/payments/server/kept-data.ts'
import '../../../../features/plugin-manager/server/kept-data.ts'
import '../../../../features/entries/server/kept-data.ts'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData, registerPersonalData, unregisterPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe.skipIf(!TEST_DATABASE_URL)('personal data per person', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.users, tables.formSubmissions, tables.emailLog, tables.auditLog]) await test.db.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'Admin' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  async function seed() {
    await test.db.insert(tables.users).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }])
    await test.db.insert(tables.formSubmissions).values([
      { formId: randomUUID(), answers: [{ id: 'n', label: 'Naam', value: 'Ann' }, { id: 'e', label: 'E-mail', value: 'Ann@Example.org' }] },
      { formId: randomUUID(), answers: [{ id: 'e', label: 'E-mail', value: 'bob@example.org' }] }
    ])
    await test.db.insert(tables.emailLog).values([
      { to: ['ann@example.org'], subject: 'Bevestig je e-mailadres', source: 'user-accounts', status: 'sent' },
      { to: ['info@example.org'], subject: 'Nieuw bericht', source: 'forms', status: 'sent' }
    ])
  }

  it('finds what is kept about one address, without case, and audits the lookup without the address', async () => {
    await seed()
    const found = await findPersonalData(ctx(), { email: ' ANN@example.org ' })
    expect(found.email).toBe('ann@example.org')
    expect(Object.fromEntries(found.kinds.map(kind => [kind.key, kind.records.length]))).toEqual({ 'user-account': 1, 'form-submissions': 1, 'email-log': 1 })
    expect(found.kinds.find(kind => kind.key === 'form-submissions')!.records[0]).toMatchObject({ answers: [{ value: 'Ann' }, { value: 'Ann@Example.org' }] })

    const [entry] = (await listAudit(ctx(), { action: 'privacy.find' })).items
    expect(entry).toMatchObject({ targetType: 'person', meta: { found: { 'user-account': 1, 'form-submissions': 1, 'email-log': 1 } } })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })

  it('deletes everything about the person and nothing about anyone else', async () => {
    await seed()
    expect(await erasePersonalData(ctx(), { email: 'ann@example.org' })).toEqual({ deleted: { 'user-account': 1, 'form-submissions': 1, 'email-log': 1 }, kept: {} })
    expect((await findPersonalData(ctx(), { email: 'ann@example.org' })).kinds).toEqual([])
    expect((await findPersonalData(ctx(), { email: 'bob@example.org' })).kinds.map(kind => kind.key).sort()).toEqual(['form-submissions', 'user-account'])
    expect(await test.db.$count(tables.emailLog)).toBe(1)

    const [entry] = (await listAudit(ctx(), { action: 'privacy.erase' })).items
    expect(entry).toMatchObject({ summary: 'Deleted the personal data of a person on their request', meta: { deleted: { 'user-account': 1 } } })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })

  it('erases a plugin’s data of a user before the user account, so its erase still finds the account (review F2)', async () => {
    // As a plugin's erase does with `ownedBy`: its rows are found through the account, which must still be there.
    registerPersonalData({ key: 'probe.notes', label: 'x', find: async () => [], erase: async (ctx, email) => {
      const accounts = await ctx.db.select({ id: tables.users.id }).from(tables.users).where(eq(tables.users.email, email))
      return accounts.length
    } })
    try {
      await seed()
      const erased = await erasePersonalData(ctx(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ 'probe.notes': 1, 'user-account': 1 })
    } finally {
      unregisterPersonalData('probe.notes')
    }
  })

  it('records what it erased before a source failed, and which one, then fails (review F2)', async () => {
    registerPersonalData({ key: 'probe.broken', label: 'x', find: async () => [], erase: async () => {
      throw new Error('The plugin’s erase failed')
    } })
    try {
      await seed()
      await expect(erasePersonalData(ctx(), { email: 'ann@example.org' })).rejects.toThrow(/erase failed/)
      const [entry] = (await listAudit(ctx(), { action: 'privacy.erase' })).items
      expect(entry).toMatchObject({ meta: { failed: 'probe.broken', deleted: { 'form-submissions': 1 } } })
    } finally {
      unregisterPersonalData('probe.broken')
    }
  })

  it('counts what the law keeps instead of deleting it', async () => {
    registerPersonalData({ key: 'test.ledger', label: 'x', keepReason: 'y', find: async (_ctx, email) => (email === 'ann@example.org' ? [{ order: 1 }] : []) })
    const found = await findPersonalData(ctx(), { email: 'ann@example.org' })
    expect(found.kinds).toEqual([{ key: 'test.ledger', label: 'x', records: [{ order: 1 }], erasable: false, keepReason: 'y' }])
    expect(await erasePersonalData(ctx(), { email: 'ann@example.org' })).toEqual({ deleted: {}, kept: { 'test.ledger': 1 } })
    expect(() => registerPersonalData({ key: 'test.neither', label: 'x', find: async () => [] })).toThrow(/erase or a keepReason/)
  })

  it('is for admins only, and needs a real address', async () => {
    await expect(findPersonalData(ctx('editor'), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(erasePersonalData(ctx('editor'), { email: 'ann@example.org' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(findPersonalData(ctx(), { email: 'not an address' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('finds a person in uninstalled plugins\' backups, and keeps the backup whole', async () => {
    await test.db.insert(tables.pluginBackups).values([
      { plugin: 'bookings', version: '1', rows: 2, data: { bookings: [{ name: 'Cas', email: 'Cas@Example.org' }, { name: 'Dirk', email: 'dirk@example.org' }] } },
      { plugin: 'shop', version: '1', rows: 1, data: { orders: [{ email: 'dirk@example.org' }] } }
    ])
    const found = await findPersonalData(ctx(), { email: 'cas@example.org' })
    expect(found.kinds).toEqual([{ key: 'plugin-backups', label: 'privacy.kinds.pluginBackups', records: [expect.objectContaining({ plugin: 'bookings' })], erasable: false, keepReason: 'privacy.kinds.pluginBackupsKept' }])
    expect(await erasePersonalData(ctx(), { email: 'cas@example.org' })).toEqual({ deleted: {}, kept: { 'plugin-backups': 1 } })
    expect(await test.db.$count(tables.pluginBackups)).toBe(2)
  })

  it('finds an editor’s account and what they did, and keeps both (architecture review, bug 8)', async () => {
    const [editor] = await test.db.insert(tables.teamMembers).values({ email: 'Eva@Example.org', name: 'Eva', role: 'editor' }).returning()
    await test.db.insert(tables.auditLog).values([
      { actorId: editor!.id, actorName: 'Eva', action: 'pages.publish', targetType: 'page', summary: 'Published Home', via: 'admin' },
      { action: 'team.login', targetType: 'team-member', summary: 'Signed in', via: 'admin' }
    ])
    const found = await findPersonalData(ctx(), { email: 'eva@example.org' })
    expect(Object.fromEntries(found.kinds.map(kind => [kind.key, kind.records.length]))).toEqual({ 'editor-account': 1, 'audit-log': 1 })
    expect(found.kinds.find(kind => kind.key === 'audit-log')!.records).toEqual([expect.objectContaining({ action: 'pages.publish', summary: 'Published Home' })])
    expect(await erasePersonalData(ctx(), { email: 'eva@example.org' })).toEqual({ deleted: {}, kept: { 'editor-account': 1, 'audit-log': 1 } })
    expect(await test.db.$count(tables.teamMembers, eq(tables.teamMembers.id, editor!.id))).toBe(1)
  })

  it('hands a user their own data, only for a verified address', async () => {
    await seed()
    await expect(exportOwnPersonalData(ctx(), null)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(exportOwnPersonalData(ctx(), { email: 'ann@example.org', emailVerified: false })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const own = await exportOwnPersonalData(Object.create(ctx(), { actor: { value: null } }) as ServiceContext, { email: 'Ann@example.org', emailVerified: true })
    expect(own.email).toBe('ann@example.org')
    expect(own.kinds.map(kind => kind.key)).toEqual(expect.arrayContaining(['user-account', 'form-submissions', 'email-log']))
    expect(JSON.stringify(own)).not.toContain('bob@')
    const [entry] = (await listAudit(ctx(), { action: 'privacy.export-own' })).items
    expect(entry).toMatchObject({ actorId: null, summary: 'A user downloaded their own data' })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })
})
