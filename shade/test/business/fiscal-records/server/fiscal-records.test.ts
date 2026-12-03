// Contacts and accounts register where people's data is found, as the API loads them.
import '../../../../features/accounts/server/kept-data.ts'
import '../../../../features/contacts/server/kept-data.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { findOrAddContact } from '../../../../features/contacts/server/contacts.ts'
import { fiscalRecordFile, issueFiscalRecord, purgeFiscalRecords } from '../../../../business/fiscal-records/server/fiscal-records.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forPlugin, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { MAIN_TENANT, scopedDb } from '../../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { setModuleSwitch } from '../../../../kernel/module-switch.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('fiscal records (decision 0002 point 21.9)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setModuleSwitch([])
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.fiscalRecords, tables.numberSeries, tables.contacts]) await test.owner.delete(table)
    setModuleSwitch([])
  })

  const base = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin') })
  const ctx = (plugin = 'shop') => forPlugin(base(), plugin)
  const pdf = (text: string) => new TextEncoder().encode(`%PDF ${text}`)
  const issue = (plugin = 'shop', extra: Partial<Parameters<typeof issueFiscalRecord>[1]> = {}) =>
    inTransaction(ctx(plugin), tx => issueFiscalRecord(tx, { series: 'invoices', kind: 'invoice', contentType: 'application/pdf', at: new Date('2026-05-01T12:00:00Z'), render: taken => pdf(taken.number), ...extra }))

  it('numbers the document, keeps it as issued, and keeps it until the end of seven whole years', async () => {
    const first = await issue()
    const second = await issue()
    expect([first.number, second.number]).toEqual(['2026-0001', '2026-0002'])
    // 1 January 2034, 00:00 in Amsterdam (23:00 UTC the day before).
    expect(first.keptUntil).toBe('2033-12-31T23:00:00.000Z')
    const file = await fiscalRecordFile(ctx(), first.id)
    expect(file).toMatchObject({ kind: 'invoice', number: '2026-0001', contentType: 'application/pdf', issuedAt: '2026-05-01T12:00:00.000Z' })
    expect(new TextDecoder().decode(file!.body)).toBe('%PDF 2026-0001')
    // Another plugin's record is not this one's.
    expect(await fiscalRecordFile(ctx('tickets'), first.id)).toBeNull()
  })

  it('leaves no record and no number when the change rolls back', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await issueFiscalRecord(tx, { series: 'invoices', kind: 'invoice', contentType: 'application/pdf', render: () => pdf('x') })
      throw new Error('the payment failed')
    })).rejects.toThrow('the payment failed')
    expect(await test.owner.select().from(tables.fiscalRecords)).toEqual([])
    expect((await issue()).number).toBe('2026-0001')
  })

  it('refuses while private files are off, a made-up context, and a malformed kind or document', async () => {
    setModuleSwitch(['files'])
    await expect(issue()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    setModuleSwitch([])
    await expect(inTransaction(base(), tx => issueFiscalRecord(tx, { series: 'invoices', kind: 'invoice', contentType: 'application/pdf', render: () => pdf('x') }))).rejects.toThrow(/context SHADE gave/)
    await expect(issue('shop', { kind: 'Invoice!' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(issue('shop', { contentType: 'pdf' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(issue('shop', { render: () => 'text' as unknown as Uint8Array })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('counts a person’s records as kept by law, with their date, and lets retention delete them once it has passed', async () => {
    const contactId = await findOrAddContact(base(), { email: 'ann@example.org' })
    const kept = await issue('shop', { contactId })
    const found = await findPersonalData(base(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'fiscal-records')).toMatchObject({ records: [{ kind: 'invoice', number: kept.number, keptUntil: kept.keptUntil, issuedBy: 'shop' }] })
    const erased = await erasePersonalData(base(), { email: 'ann@example.org' })
    expect(erased.kept).toMatchObject({ 'fiscal-records': 1 })
    expect(await test.owner.select({ id: tables.fiscalRecords.id }).from(tables.fiscalRecords)).toHaveLength(1)
    // Its contact stays with it.
    expect(await test.owner.select({ id: tables.contacts.id }).from(tables.contacts)).toHaveLength(1)

    expect(await purgeFiscalRecords(scopedDb(test.db, { owner: 'business', tenant: MAIN_TENANT }), new Date('2033-12-31T22:59:59Z'))).toBe(0)
    expect(await purgeFiscalRecords(scopedDb(test.db, { owner: 'business', tenant: MAIN_TENANT }), new Date('2033-12-31T23:00:00Z'))).toBe(1)
  })
})
