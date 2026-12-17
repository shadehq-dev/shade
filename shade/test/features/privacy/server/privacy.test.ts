// Every part registers what it keeps (cleanup step 5), loaded by its service in the API.
import '../../../../modules/email/email/server/kept-data.ts'
import '../../../../modules/team/team/server/kept-data.ts'
import '../../../../modules/accounts/accounts/server/kept-data.ts'
import '../../../../modules/packages/packages/server/kept-data.ts'
import '../../../../modules/content/entries/server/kept-data.ts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asModule, type ServiceContext } from '../../../../kernel/context.ts'
import { accountsForModules } from '../../../../kernel/upgrades/narrow-views.ts'
import { applyRowSecurity, registeredCoreTables } from '../../../../kernel/upgrades/row-security.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { listAudit } from '../../../../modules/audit/audit/server/audit.ts'
import { erasePersonalData, exportOwnPersonalData, findPersonalData, registerPersonalData, unregisterPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('personal data per person', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.accounts, tables.emailLog, tables.auditLog]) await test.owner.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, { actor: testActor(role, 'Admin') })

  async function seed() {
    await test.owner.insert(tables.accounts).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }])
    await test.owner.insert(tables.emailLog).values([
      { to: ['ann@example.org'], subject: 'Bevestig je e-mailadres', source: 'accounts', status: 'sent' },
      { to: ['info@example.org'], subject: 'Nieuw bericht', source: 'test', status: 'sent' }
    ])
  }

  it('finds what is kept about one address, without case, and audits the lookup without the address', async () => {
    await seed()
    const found = await findPersonalData(ctx(), { email: ' ANN@example.org ' })
    expect(found.email).toBe('ann@example.org')
    expect(Object.fromEntries(found.kinds.map(kind => [kind.key, kind.records.length]))).toEqual({ 'account-account': 1, 'email-log': 1 })

    const [entry] = (await listAudit(ctx(), { action: 'privacy.find' })).items
    expect(entry).toMatchObject({ targetType: 'person', meta: { found: { 'account-account': 1, 'email-log': 1 } } })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })

  it('deletes everything about the person and nothing about anyone else', async () => {
    await seed()
    expect(await erasePersonalData(ctx(), { email: 'ann@example.org' })).toEqual({ deleted: { 'account-account': 1, 'email-log': 1 }, kept: {} })
    expect((await findPersonalData(ctx(), { email: 'ann@example.org' })).kinds).toEqual([])
    expect((await findPersonalData(ctx(), { email: 'bob@example.org' })).kinds.map(kind => kind.key).sort()).toEqual(['account-account'])
    expect(await test.owner.$count(tables.emailLog)).toBe(1)

    const [entry] = (await listAudit(ctx(), { action: 'privacy.erase' })).items
    expect(entry).toMatchObject({ summary: 'Deleted the personal data of a person on their request', meta: { deleted: { 'email-log': 1 } } })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })

  it('erases a plugin’s data of a user before the user account, so its erase still finds the account (review F2)', async () => {
    // As a module's erase does with `ownedBy`: its rows are found through the account, which must still be there, read
    // as the module through the narrow view of accounts that a module whose tables refer to accounts reads.
    registerPersonalData({ key: 'probe.notes', label: 'x', find: async () => [], erase: async (ctx, email) => {
      const accounts = await asModule(ctx, 'probe').db.select({ id: accountsForModules.id }).from(accountsForModules).where(eq(accountsForModules.email, email))
      return accounts.length
    } })
    try {
      await applyRowSecurity(test.owner, registeredCoreTables(), [{ view: 'accounts_for_packages', reader: 'package:probe' }])
      await seed()
      const erased = await erasePersonalData(ctx(), { email: 'ann@example.org' })
      expect(erased.deleted).toMatchObject({ 'probe.notes': 1, 'account-account': 1 })
    } finally {
      unregisterPersonalData('probe.notes')
      await applyRowSecurity(test.owner, registeredCoreTables())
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
      expect(entry).toMatchObject({
        summary: 'Deleted part of the personal data of a person on their request: a source failed',
        meta: { failed: 'probe.broken', deleted: { 'email-log': 1 } }
      })
    } finally {
      unregisterPersonalData('probe.broken')
    }
  })

  it('says nothing was deleted when the first source fails', async () => {
    // A source kept outside the database goes first, so its failure stops the erase before anything is deleted.
    registerPersonalData({ key: 'probe.outside', label: 'x', outsideDatabase: true, find: async () => [], erase: async () => {
      throw new Error('The program is stopped')
    } })
    try {
      await seed()
      await expect(erasePersonalData(ctx(), { email: 'ann@example.org' })).rejects.toThrow(/stopped/)
      const [entry] = (await listAudit(ctx(), { action: 'privacy.erase' })).items
      expect(entry).toMatchObject({
        summary: 'Deleted no personal data of a person on their request: a source failed',
        meta: { failed: 'probe.outside', deleted: {} }
      })
      expect(await test.owner.$count(tables.emailLog)).toBe(2)
    } finally {
      unregisterPersonalData('probe.outside')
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
    await test.owner.insert(tables.moduleBackups).values([
      { module: 'bookings', version: '1', rows: 2, data: { bookings: [{ name: 'Cas', email: 'Cas@Example.org' }, { name: 'Dirk', email: 'dirk@example.org' }] } },
      { module: 'shop', version: '1', rows: 1, data: { orders: [{ email: 'dirk@example.org' }] } }
    ])
    const found = await findPersonalData(ctx(), { email: 'cas@example.org' })
    expect(found.kinds).toEqual([{ key: 'plugin-backups', label: 'privacy.kinds.moduleBackups', records: [expect.objectContaining({ plugin: 'bookings' })], erasable: false, keepReason: 'privacy.kinds.moduleBackupsKept' }])
    expect(await erasePersonalData(ctx(), { email: 'cas@example.org' })).toEqual({ deleted: {}, kept: { 'plugin-backups': 1 } })
    expect(await test.owner.$count(tables.moduleBackups)).toBe(2)
  })

  it('finds an editor’s account and what they did, and keeps both (architecture review, bug 8)', async () => {
    const [editor] = await test.owner.insert(tables.teamMembers).values({ email: 'Eva@Example.org', name: 'Eva', role: 'editor' }).returning()
    await test.owner.insert(tables.auditLog).values([
      { actorId: editor!.id, actorName: 'Eva', action: 'pages.publish', targetType: 'page', summary: 'Published Home', via: 'admin' },
      { action: 'team.login', targetType: 'team-member', summary: 'Signed in', via: 'admin' }
    ])
    const found = await findPersonalData(ctx(), { email: 'eva@example.org' })
    expect(Object.fromEntries(found.kinds.map(kind => [kind.key, kind.records.length]))).toEqual({ 'editor-account': 1, 'audit-log': 1 })
    expect(found.kinds.find(kind => kind.key === 'audit-log')!.records).toEqual([expect.objectContaining({ action: 'pages.publish', summary: 'Published Home' })])
    expect(await erasePersonalData(ctx(), { email: 'eva@example.org' })).toEqual({ deleted: {}, kept: { 'editor-account': 1, 'audit-log': 1 } })
    expect(await test.owner.$count(tables.teamMembers, eq(tables.teamMembers.id, editor!.id))).toBe(1)
  })

  it('hands a user their own data, only for a verified address', async () => {
    await seed()
    await expect(exportOwnPersonalData(ctx(), null)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const own = await exportOwnPersonalData(Object.create(ctx(), { actor: { value: null } }) as ServiceContext, { email: 'Ann@example.org' })
    expect(own.email).toBe('ann@example.org')
    expect(own.kinds.map(kind => kind.key)).toEqual(expect.arrayContaining(['account-account', 'email-log']))
    expect(JSON.stringify(own)).not.toContain('bob@')
    const [entry] = (await listAudit(ctx(), { action: 'privacy.export-own' })).items
    expect(entry).toMatchObject({ actorId: null, summary: 'A user downloaded their own data' })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })
})
