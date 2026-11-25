// Contacts and accounts register where people's data is found, as the API loads them.
import '../../../../features/accounts/server/kept-data.ts'
import '../../../../business/contacts/server/kept-data.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { findOrAddContact } from '../../../../business/contacts/server/contacts.ts'
import { fiscalRecordFile, issueFiscalRecord, purgeFiscalRecords } from '../../../../business/fiscal-records/server/fiscal-records.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forPlugin, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { setFeatureSwitch } from '../../../../kernel/features.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('fiscal records (decision 0055 point 7.9)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setFeatureSwitch([])
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.fiscalRecords, tables.numberSeries, tables.contacts]) await test.db.delete(table)
    setFeatureSwitch([])
  })

  const base = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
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
    expect(await test.db.select().from(tables.fiscalRecords)).toEqual([])
    expect((await issue()).number).toBe('2026-0001')
  })

  it('refuses while private files are off, a made-up context, and a malformed kind or document', async () => {
    setFeatureSwitch(['files'])
    await expect(issue()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    setFeatureSwitch([])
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
    expect(await test.db.select({ id: tables.fiscalRecords.id }).from(tables.fiscalRecords)).toHaveLength(1)
    // Its contact stays with it.
    expect(await test.db.select({ id: tables.contacts.id }).from(tables.contacts)).toHaveLength(1)

    expect(await purgeFiscalRecords(test.db, new Date('2033-12-31T22:59:59Z'))).toBe(0)
    expect(await purgeFiscalRecords(test.db, new Date('2033-12-31T23:00:00Z'))).toBe(1)
  })
})
