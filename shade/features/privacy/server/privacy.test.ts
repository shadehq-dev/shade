import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { listAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { erasePersonalData, findPersonalData, registerPersonalData } from './privacy'

describe.skipIf(!TEST_DATABASE_URL)('personal data per person', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.visitors, tables.formSubmissions, tables.emailLog, tables.auditLog]) await test.db.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'Admin' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  async function seed() {
    await test.db.insert(tables.visitors).values([{ email: 'ann@example.org', name: 'Ann' }, { email: 'bob@example.org', name: 'Bob' }])
    await test.db.insert(tables.formSubmissions).values([
      { formId: randomUUID(), answers: [{ id: 'n', label: 'Naam', value: 'Ann' }, { id: 'e', label: 'E-mail', value: 'Ann@Example.org' }] },
      { formId: randomUUID(), answers: [{ id: 'e', label: 'E-mail', value: 'bob@example.org' }] }
    ])
    await test.db.insert(tables.emailLog).values([
      { to: ['ann@example.org'], subject: 'Bevestig je e-mailadres', source: 'visitor-accounts', status: 'sent' },
      { to: ['info@example.org'], subject: 'Nieuw bericht', source: 'contact-form', status: 'sent' }
    ])
  }

  it('finds what is kept about one address, without case, and audits the lookup without the address', async () => {
    await seed()
    const found = await findPersonalData(ctx(), { email: ' ANN@example.org ' })
    expect(found.email).toBe('ann@example.org')
    expect(Object.fromEntries(found.kinds.map(kind => [kind.key, kind.records.length]))).toEqual({ 'visitor-account': 1, 'form-submissions': 1, 'email-log': 1 })
    expect(found.kinds.find(kind => kind.key === 'form-submissions')!.records[0]).toMatchObject({ answers: [{ value: 'Ann' }, { value: 'Ann@Example.org' }] })

    const [entry] = (await listAudit(ctx(), { action: 'privacy.find' })).items
    expect(entry).toMatchObject({ targetType: 'person', meta: { found: { 'visitor-account': 1, 'form-submissions': 1, 'email-log': 1 } } })
    expect(JSON.stringify(entry)).not.toContain('ann@')
  })

  it('deletes everything about the person and nothing about anyone else', async () => {
    await seed()
    expect(await erasePersonalData(ctx(), { email: 'ann@example.org' })).toEqual({ deleted: { 'visitor-account': 1, 'form-submissions': 1, 'email-log': 1 }, kept: {} })
    expect((await findPersonalData(ctx(), { email: 'ann@example.org' })).kinds).toEqual([])
    expect((await findPersonalData(ctx(), { email: 'bob@example.org' })).kinds.map(kind => kind.key)).toEqual(['visitor-account', 'form-submissions'])
    expect(await test.db.$count(tables.emailLog)).toBe(1)

    const [entry] = (await listAudit(ctx(), { action: 'privacy.erase' })).items
    expect(entry).toMatchObject({ summary: 'Deleted the personal data of a person on their request', meta: { deleted: { 'visitor-account': 1 } } })
    expect(JSON.stringify(entry)).not.toContain('ann@')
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
})
