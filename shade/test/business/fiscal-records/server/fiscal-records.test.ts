// Contacts and accounts register where people's data is found, as the API loads them.
import '../../../../modules/accounts/accounts/server/kept-data.ts'
import '../../../../modules/contacts/contacts/server/kept-data.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { findOrAddContact } from '../../../../modules/contacts/contacts/server/contacts.ts'
import '../../../../modules/business/fiscal-records/server/entity.ts'
// Registers the Netherlands' rules with the country registry, as the API loads the module.
import '../../../../modules/country-nl/country-nl/server/index.ts'
import { listEntityRecords } from '../../../../modules/content/entries/server/entities.ts'
import { entityRoutes } from '../../../../modules/content/entries/server/entity-routes.ts'
import { fiscalRecordFile, issueFiscalRecord, purgeFiscalRecords } from '../../../../modules/business/fiscal-records/server/fiscal-records.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forModule, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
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
    for (const table of [tables.fiscalRecords, tables.numberSeries, tables.contacts, tables.locations]) await test.owner.delete(table)
    setModuleSwitch([])
  })

  const base = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin') })
  const ctx = (plugin = 'shop') => forModule(base(), plugin)
  const pdf = (text: string) => new TextEncoder().encode(`%PDF ${text}`)
  const issue = (plugin = 'shop', extra: Partial<Parameters<typeof issueFiscalRecord>[1]> = {}) =>
    inTransaction(ctx(plugin), tx => issueFiscalRecord(tx, { series: 'invoices', kind: 'invoice', contentType: 'application/pdf', at: new Date('2026-05-01T12:00:00Z'), render: taken => pdf(taken.number), ...extra }))

  it('numbers the document, keeps it as issued, and keeps it until the end of seven whole years', async () => {
    const first = await issue()
    const second = await issue()
    expect([first.number, second.number]).toEqual(['2026-0001', '2026-0002'])
    // The EU's default retention while no country module is on: five years, so 1 January 2032, 00:00 in Amsterdam (23:00 UTC the day before).
    expect(first.keptUntil).toBe('2031-12-31T23:00:00.000Z')
    const file = await fiscalRecordFile(ctx(), first.id)
    expect(file).toMatchObject({ kind: 'invoice', number: '2026-0001', country: 'EU', contentType: 'application/pdf', issuedAt: '2026-05-01T12:00:00.000Z' })
    expect(new TextDecoder().decode(file!.body)).toBe('%PDF 2026-0001')
    // Another module's record is not this one's.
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

    // Under the EU's default retention (five years) the record is kept until 1 January 2032, 00:00 in Amsterdam.
    expect(await purgeFiscalRecords(scopedDb(test.db, { owner: 'business', tenant: MAIN_TENANT }), new Date('2031-12-31T22:59:59Z'))).toBe(0)
    expect(await purgeFiscalRecords(scopedDb(test.db, { owner: 'business', tenant: MAIN_TENANT }), new Date('2031-12-31T23:00:00Z'))).toBe(1)
    // Off never stops privacy or retention (decision 0019 point 15.5): with business switched off, the look-up still finds the record and the purge still deletes it once its date has passed.
    await issue('shop', { contactId })
    setModuleSwitch(['business'])
    expect((await findPersonalData(base(), { email: 'ann@example.org' })).kinds.find(kind => kind.key === 'fiscal-records')?.records).toHaveLength(1)
    expect(await purgeFiscalRecords(scopedDb(test.db, { owner: 'business', tenant: MAIN_TENANT }), new Date('2032-01-01T00:00:00Z'))).toBe(1)
  })

  it('lists the records with search on the generated service, read-only (RS5i, gap G3)', async () => {
    await issue()
    await issue('shop', { kind: 'credit', contactId: await findOrAddContact(base(), { email: 'ann@example.org' }) })
    await issue('tickets')
    // The list searches the number, the kind and the owner; the write routes do not exist (a record is written once).
    const paths = entityRoutes().filter(route => route.path.startsWith('/fiscal-records')).map(route => `${route.method} ${route.path}`)
    expect(paths.sort()).toEqual(['GET /fiscal-records', 'GET /fiscal-records/:id', 'GET /fiscal-records/descriptor'])
    const listed = await listEntityRecords(base(), 'business', 'fiscal-records', {})
    expect(listed.items.map(row => `${row.data.owner}:${row.data.number}`).sort()).toEqual(['shop:2026-0001', 'shop:2026-0002', 'tickets:2026-0001'])
    const searched = await listEntityRecords(base(), 'business', 'fiscal-records', { search: 'credit' })
    expect(searched.items.map(row => row.data.kind)).toEqual(['credit'])
    const one = await listEntityRecords(base(), 'business', 'fiscal-records', { where: JSON.stringify({ number: { eq: '2026-0001' }, owner: { eq: 'shop' } }) })
    expect(one.items[0]).toMatchObject({ data: { number: '2026-0001', owner: 'shop', contact: null } })
    // The document itself is no field of the entity.
    expect(one.items[0]!.data.body).toBeUndefined()
    // Only the team may read them.
    await expect(listEntityRecords(testContext(test.db, { actor: testActor('editor', 'Editor') }), 'business', 'fiscal-records', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
  it('names the country whose rules made the record: NL while country-nl is on, the EU defaults when it is off', async () => {
    await test.owner.insert(tables.locations).values({ name: 'BV', line1: 'Dam 1', postalCode: '1012 JS', city: 'Amsterdam', country: 'NL', main: true })
    // country-nl on (nothing switched off): the Netherlands' seven-year retention.
    const nl = await issue()
    expect(nl.country).toBe('NL')
    expect(nl.keptUntil).toBe('2033-12-31T23:00:00.000Z')
    // country-nl off: the EU's defaults again, even with a Dutch location.
    setModuleSwitch(['country-nl'])
    const eu = await issue()
    expect(eu.country).toBe('EU')
    expect(eu.keptUntil).toBe('2031-12-31T23:00:00.000Z')
  })
})
