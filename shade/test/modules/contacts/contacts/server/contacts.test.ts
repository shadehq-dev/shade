// Accounts register where their accounts are found (decision 0009), as the API loads them.
import '../../../../../modules/accounts/accounts/server/kept-data.ts'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { confirmAccountContact, confirmContact, findOrAddContact } from '../../../../../modules/contacts/contacts/server/contacts.ts'
import { getEntityRecord, listEntityRecords } from '../../../../../modules/content/entries/server/entities.ts'
import { erasePersonalData, findPersonalData, registerPersonalData, unregisterPersonalData } from '../../../../../features/privacy/server/privacy.ts'
import { insertAccounts } from '../../../../testing/accounts.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

// The People screen's list and one contact are the contacts record entity's generated service (RS5i).
const getContact = (ctx: ServiceContext, id: string) => getEntityRecord(ctx, 'contacts', 'contacts', id).then(row => row.data)
const listContacts = (ctx: ServiceContext, query: Record<string, string> = {}) => listEntityRecords(ctx, 'contacts', 'contacts', query)

describe('contacts (decision 0002 point 24)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    // A module's table of records the law keeps, referring to a contact as `contactReference` does.
    await test.owner.execute(sql`create table kept_orders (id serial primary key, contact_id uuid not null references contacts(id) on delete restrict, paid boolean not null)`)
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.execute(sql`delete from kept_orders`)
    for (const table of [tables.contacts, tables.accounts, tables.auditLog]) await test.owner.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, { actor: testActor(role, 'Admin') })

  it('finds or adds one contact per address, the same answer either way, unconfirmed and without an account', async () => {
    const first = await findOrAddContact(ctx(), { email: ' Ann@Example.org ', language: 'nl' })
    const again = await findOrAddContact(ctx(), { email: 'ann@example.org' })
    expect(again).toBe(first)
    const contact = await getContact(ctx(), first)
    // The language last given stays when none is given.
    expect(contact).toMatchObject({ email: 'ann@example.org', language: 'nl', confirmedAt: null, account: null })
    await findOrAddContact(ctx(), { email: 'ann@example.org', language: 'en-GB' })
    expect((await getContact(ctx(), first)).language).toBe('en-GB')
    await expect(findOrAddContact(ctx(), { email: 'not an address' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('never links an account by a typed address, only when the person signs in with it', async () => {
    const [user] = await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann' }])
    const id = await findOrAddContact(ctx(), { email: 'ann@example.org' })
    expect((await getContact(ctx(), id)).account).toBeNull()

    // A confirmation link a module sent proves the address, and links nothing.
    await confirmContact(ctx(), id)
    const confirmed = await getContact(ctx(), id)
    expect(confirmed.confirmedAt).not.toBeNull()
    expect(confirmed.account).toBeNull()
    await confirmContact(ctx(), 'not-an-id')

    // Signing in confirms and links; a new address gets its contact then.
    await confirmAccountContact(test.owner, { id: user!.id, email: user!.email })
    expect(await getContact(ctx(), id)).toMatchObject({ account: user!.id, confirmedAt: confirmed.confirmedAt })
    await confirmAccountContact(test.owner, { id: user!.id, email: 'Ann.New@example.org' })
    const [moved] = await test.owner.select().from(tables.contacts).where(eq(tables.contacts.email, 'ann.new@example.org'))
    expect(moved).toMatchObject({ accountId: user!.id })
    expect(moved!.confirmedAt).not.toBeNull()
  })

  it('lists and shows contacts to admins only, searching by part of the address (the generated service, RS5i)', async () => {
    await findOrAddContact(ctx(), { email: 'ann@example.org' })
    await findOrAddContact(ctx(), { email: 'bob@example.org' })
    expect((await listContacts(ctx(), { search: 'ann' })).items.map(row => row.data.email)).toEqual(['ann@example.org'])
    expect((await listContacts(ctx(), {})).items).toHaveLength(2)
    // Keyset paging: the second page comes after the `next` cursor the first page gave.
    const first = await listContacts(ctx(), { limit: '1' })
    expect(first.items).toHaveLength(1)
    expect(first.next).toBeTruthy()
    expect((await listContacts(ctx(), { limit: '1', after: first.next! })).items).toHaveLength(1)
    await expect(listContacts(ctx('editor'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getEntityRecord(ctx(), 'contacts', 'contacts', '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('finds and erases a person by contact; a contact rows the law keeps refer to stays, counted as kept', async () => {
    const ann = await findOrAddContact(ctx(), { email: 'ann@example.org' })
    const bob = await findOrAddContact(ctx(), { email: 'bob@example.org' })
    await test.owner.execute(sql`insert into kept_orders (contact_id, paid) values (${ann}, true), (${ann}, false), (${bob}, false)`)
    // As a module's source: unpaid orders may go, paid ones the law keeps.
    registerPersonalData({
      key: 'test-orders',
      label: 'x',
      keepReason: 'y',
      find: async (inner, _email, _ids, contactIds) => contactIds.length
        ? (await inner.db.execute<{ id: number }>(sql`select id from kept_orders where contact_id in (${sql.join(contactIds.map(id => sql`${id}`), sql`, `)})`)).map(row => row)
        : [],
      erase: async (inner, _email, _ids, contactIds) => contactIds.length
        ? (await inner.db.execute(sql`delete from kept_orders where paid = false and contact_id in (${sql.join(contactIds.map(id => sql`${id}`), sql`, `)}) returning id`)).length
        : 0
    })
    try {
      const found = await findPersonalData(ctx(), { email: 'ann@example.org' })
      expect(found.kinds.find(kind => kind.key === 'test-orders')?.records).toHaveLength(2)
      expect(found.kinds.find(kind => kind.key === 'contacts')?.records).toEqual([expect.objectContaining({ email: 'ann@example.org' })])

      // Ann's unpaid order goes, the paid one stays, and so does her contact.
      expect(await erasePersonalData(ctx(), { email: 'ann@example.org' })).toEqual({
        deleted: { 'test-orders': 1 },
        kept: { 'test-orders': 1, 'contacts': 1 }
      })
      // Bob's only order may go: then his contact goes too. Nobody else's is touched.
      expect(await erasePersonalData(ctx(), { email: 'bob@example.org' })).toEqual({ deleted: { 'test-orders': 1, 'contacts': 1 }, kept: {} })
      expect((await test.owner.select().from(tables.contacts)).map(row => row.email)).toEqual(['ann@example.org'])
    } finally {
      unregisterPersonalData('test-orders')
    }
  })

  it('finds the contacts linked to the account with the address, whatever their own address', async () => {
    const [user] = await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann' }])
    await confirmAccountContact(test.owner, { id: user!.id, email: 'old@example.org' })
    const found = await findPersonalData(ctx(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'contacts')?.records).toEqual([expect.objectContaining({ email: 'old@example.org' })])
  })
})
