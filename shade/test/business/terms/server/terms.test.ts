// Contacts and accounts register where people's data is found, as the API loads them.
import '../../../../modules/accounts/accounts/server/kept-data.ts'
import '../../../../modules/contacts/contacts/server/kept-data.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { findOrAddContact } from '../../../../modules/contacts/contacts/server/contacts.ts'
import { acceptTerms, termsVersion } from '../../../../modules/business/terms/server/terms.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forModule, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('terms acceptance (decision 0002 point 21.11)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.termsAcceptances)
    await test.owner.delete(tables.contacts)
  })

  const base = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin') })
  const ctx = () => forModule(base(), 'shop')
  const text = 'Ik ga akkoord met de algemene voorwaarden.'

  it('keeps who accepted which version of which terms, for what and when', async () => {
    const contactId = await findOrAddContact(base(), { email: 'ann@example.org' })
    const at = new Date('2026-11-18T10:00:00Z')
    const accepted = await acceptTerms(ctx(), { terms: 'checkout', text: ` ${text} `, contactId, subject: { type: 'order', id: 'o-1' }, withdrawal: 'goods', at })
    expect(accepted).toMatchObject({ version: termsVersion(text), acceptedAt: '2026-11-18T10:00:00.000Z' })
    expect(accepted.version).toMatch(/^[0-9a-f]{16}$/)
    const [row] = await test.owner.select().from(tables.termsAcceptances)
    expect(row).toMatchObject({ owner: 'shop', terms: 'checkout', text, contactId, subjectType: 'order', subjectId: 'o-1', withdrawal: 'goods' })
    // Another text is another version.
    expect(termsVersion('I agree to the terms and conditions.')).not.toBe(accepted.version)
  })

  it('counts the proof as kept when the person is erased, with their contact', async () => {
    const contactId = await findOrAddContact(base(), { email: 'ann@example.org' })
    await acceptTerms(ctx(), { terms: 'checkout', text, contactId, subject: { type: 'order', id: 'o-1' }, withdrawal: 'goods' })
    const found = await findPersonalData(base(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'terms-acceptances')).toMatchObject({ erasable: false, records: [{ terms: 'checkout', text, for: 'order', by: 'shop' }] })
    expect((await erasePersonalData(base(), { email: 'ann@example.org' })).kept).toMatchObject({ 'terms-acceptances': 1 })
    expect(await test.owner.select({ id: tables.contacts.id }).from(tables.contacts)).toHaveLength(1)
  })

  it('refuses a made-up context and malformed input', async () => {
    const contactId = await findOrAddContact(base(), { email: 'ann@example.org' })
    const good = { terms: 'checkout', text, contactId, subject: { type: 'order', id: 'o-1' }, withdrawal: 'goods' as const }
    await expect(acceptTerms(base(), good)).rejects.toThrow(/context SHADE gave/)
    await expect(acceptTerms(ctx(), { ...good, terms: 'Checkout!' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'terms' }] })
    await expect(acceptTerms(ctx(), { ...good, text: ' ' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'text' }] })
    await expect(acceptTerms(ctx(), { ...good, contactId: 'x' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'contactId' }] })
    await expect(acceptTerms(ctx(), { ...good, withdrawal: 'forever' as never })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'withdrawal' }] })
  })
})
