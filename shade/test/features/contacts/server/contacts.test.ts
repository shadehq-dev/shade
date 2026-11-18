// Users register where their accounts are found (decision 0011), as the API loads them.
import '../../../../features/users/server/kept-data.ts'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { confirmAccountContact, confirmContact, findOrAddContact, getContact, listContacts } from '../../../../features/contacts/server/contacts.ts'
import { erasePersonalData, findPersonalData, registerPersonalData, unregisterPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('contacts (decision 0053 point 6)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    // A plugin's table of records the law keeps, referring to a contact as `contactReference` does.
    await test.db.execute(sql`create table kept_orders (id serial primary key, contact_id uuid not null references contacts(id) on delete restrict, paid boolean not null)`)
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.execute(sql`delete from kept_orders`)
    for (const table of [tables.contacts, tables.users, tables.auditLog]) await test.db.delete(table)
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
    rebuild: { request: () => {}, flush: async () => {} }
  })

  it('finds or adds one contact per address, the same answer either way, unconfirmed and without an account', async () => {
    const first = await findOrAddContact(ctx(), { email: ' Ann@Example.org ', language: 'nl' })
    const again = await findOrAddContact(ctx(), { email: 'ann@example.org' })
    expect(again).toBe(first)
    const contact = await getContact(ctx(), first)
    // The language last given stays when none is given.
    expect(contact).toMatchObject({ email: 'ann@example.org', language: 'nl', confirmedAt: null, accountId: null })
    await findOrAddContact(ctx(), { email: 'ann@example.org', language: 'en-GB' })
    expect((await getContact(ctx(), first)).language).toBe('en-GB')
    await expect(findOrAddContact(ctx(), { email: 'not an address' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('never links an account by a typed address, only when the person signs in with it', async () => {
    const [user] = await test.db.insert(tables.users).values({ email: 'ann@example.org', name: 'Ann', emailVerified: true }).returning()
    const id = await findOrAddContact(ctx(), { email: 'ann@example.org' })
    expect((await getContact(ctx(), id)).accountId).toBeNull()

    // A confirmation link a plugin sent proves the address, and links nothing.
    await confirmContact(ctx(), id)
    const confirmed = await getContact(ctx(), id)
    expect(confirmed.confirmedAt).not.toBeNull()
    expect(confirmed.accountId).toBeNull()
    await confirmContact(ctx(), 'not-an-id')

    // Signing in confirms and links; a new address gets its contact then.
    await confirmAccountContact(test.db, { id: user!.id, email: user!.email })
    expect(await getContact(ctx(), id)).toMatchObject({ accountId: user!.id, confirmedAt: confirmed.confirmedAt })
    await confirmAccountContact(test.db, { id: user!.id, email: 'Ann.New@example.org' })
    const [moved] = await test.db.select().from(tables.contacts).where(eq(tables.contacts.email, 'ann.new@example.org'))
    expect(moved).toMatchObject({ accountId: user!.id })
    expect(moved!.confirmedAt).not.toBeNull()
  })

  it('lists and shows contacts to admins only, searching by part of the address', async () => {
    await findOrAddContact(ctx(), { email: 'ann@example.org' })
    await findOrAddContact(ctx(), { email: 'bob@example.org' })
    expect((await listContacts(ctx(), { search: 'ann' })).items.map(contact => contact.email)).toEqual(['ann@example.org'])
    expect((await listContacts(ctx(), {})).total).toBe(2)
    await expect(listContacts(ctx('editor'), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getContact(ctx(), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('finds and erases a person by contact; a contact rows the law keeps refer to stays, counted as kept', async () => {
    const ann = await findOrAddContact(ctx(), { email: 'ann@example.org' })
    const bob = await findOrAddContact(ctx(), { email: 'bob@example.org' })
    await test.db.execute(sql`insert into kept_orders (contact_id, paid) values (${ann}, true), (${ann}, false), (${bob}, false)`)
    // As a plugin's source: unpaid orders may go, paid ones the law keeps.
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
      expect((await test.db.select().from(tables.contacts)).map(row => row.email)).toEqual(['ann@example.org'])
    } finally {
      unregisterPersonalData('test-orders')
    }
  })

  it('finds the contacts linked to the account with the address, whatever their own address', async () => {
    const [user] = await test.db.insert(tables.users).values({ email: 'ann@example.org', name: 'Ann', emailVerified: true }).returning()
    await confirmAccountContact(test.db, { id: user!.id, email: 'old@example.org' })
    const found = await findPersonalData(ctx(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'contacts')?.records).toEqual([expect.objectContaining({ email: 'old@example.org' })])
  })
})
