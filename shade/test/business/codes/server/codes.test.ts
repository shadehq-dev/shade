import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createVault, type Vault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { CODE_ALPHABET } from '../../../../business/codes/shared/codes.ts'
import { issueCode, issueToken, peekCode, peekToken, redeemCode, redeemToken } from '../../../../business/codes/server/codes.ts'
import { findOrAddContact } from '../../../../business/contacts/server/contacts.ts'
import { rotateSecrets } from '../../../../features/plugin-manager/server/secrets-rotation.ts'
import { retentionTargets } from '../../../../features/retention/server/retention.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const OLD_SECRET = 'a-test-secret-that-is-long-enough-to-use'
const NEW_SECRET = 'another-test-secret-long-enough-to-use-too'

describe('codes and signed links (decision 0055 point 7.8)', () => {
  let test: TestDatabase
  let vault: Vault

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    vault = createVault(OLD_SECRET, 'shade:plugin-settings')
    for (const table of [tables.codes, tables.contacts, tables.providerSettings]) await test.db.delete(table)
  })

  const base = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    vault,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'System' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const plugin = (name = 'bookings') => asPlugin(base(), name)
  const HOUR = 60 * 60_000

  it('keeps only a keyed hash, and opens its subject for its own owner and purpose only', async () => {
    const token = await issueToken(plugin(), { purpose: 'appointment-cancel', subject: 'a1', expiresInMs: HOUR })
    expect(token).toMatch(/^[\w-]{43}$/)
    const [row] = await test.db.select().from(tables.codes)
    expect(row).toMatchObject({ owner: 'bookings', purpose: 'appointment-cancel', subject: 'a1', uses: 0, maxUses: 1 })
    expect(JSON.stringify(row)).not.toContain(token)
    // Not a plain hash: a database dump alone can't be used to check guesses.
    expect(row!.hash).not.toBe(createHash('sha256').update(token).digest('hex'))

    expect(await peekToken(plugin(), { purpose: 'appointment-cancel', secret: token })).toEqual({ subject: 'a1', left: 1 })
    // Another purpose, another plugin, core, a wrong token: all the same null.
    expect(await peekToken(plugin(), { purpose: 'appointment-confirm', secret: token })).toBeNull()
    expect(await redeemToken(plugin('other'), { purpose: 'appointment-cancel', secret: token })).toBeNull()
    expect(await redeemToken(base(), { purpose: 'appointment-cancel', secret: token })).toBeNull()
    expect(await redeemToken(plugin(), { purpose: 'appointment-cancel', secret: `${token.slice(0, -1)}${token.endsWith('x') ? 'y' : 'x'}` })).toBeNull()
    // Peeking used nothing.
    expect(await redeemToken(plugin(), { purpose: 'appointment-cancel', secret: token })).toEqual({ subject: 'a1' })
  })

  it('works until it expires and until its use limit, and a refusal never says which', async () => {
    const now = new Date()
    const token = await issueToken(plugin(), { purpose: 'ticket', subject: 't1', expiresInMs: HOUR, maxUses: 2 }, now)
    expect(await redeemToken(plugin(), { purpose: 'ticket', secret: token }, now)).toEqual({ subject: 't1' })
    expect(await redeemToken(plugin(), { purpose: 'ticket', secret: token }, now)).toEqual({ subject: 't1' })
    expect(await redeemToken(plugin(), { purpose: 'ticket', secret: token }, now)).toBeNull()
    // The holder may still be told what it was for: used up, not wrong.
    expect(await peekToken(plugin(), { purpose: 'ticket', secret: token }, now)).toEqual({ subject: 't1', left: 0 })

    const later = await issueToken(plugin(), { purpose: 'ticket', subject: 't2', expiresInMs: HOUR }, now)
    expect(await peekToken(plugin(), { purpose: 'ticket', secret: later }, new Date(now.getTime() + HOUR - 1))).toEqual({ subject: 't2', left: 1 })
    expect(await peekToken(plugin(), { purpose: 'ticket', secret: later }, new Date(now.getTime() + HOUR))).toBeNull()
    expect(await redeemToken(plugin(), { purpose: 'ticket', secret: later }, new Date(now.getTime() + HOUR))).toBeNull()
  })

  it('never lets two redeems at once pass the limit', async () => {
    const token = await issueToken(plugin(), { purpose: 'ticket', subject: 't1', expiresInMs: HOUR, maxUses: 3 })
    const results = await Promise.all(Array.from({ length: 10 }, () => redeemToken(plugin(), { purpose: 'ticket', secret: token })))
    expect(results.filter(Boolean)).toHaveLength(3)
    const [row] = await test.db.select().from(tables.codes)
    expect(row!.uses).toBe(3)
  })

  it('confirms the contact a link was sent to when it is redeemed (decision 0053 point 6.3)', async () => {
    const contactId = await findOrAddContact(base(), { email: 'ann@example.org' })
    const token = await issueToken(plugin(), { purpose: 'appointment-confirm', subject: 'a1', expiresInMs: HOUR, contactId })
    await peekToken(plugin(), { purpose: 'appointment-confirm', secret: token })
    const contact = async () => (await test.db.select().from(tables.contacts).where(eq(tables.contacts.id, contactId)))[0]!
    expect((await contact()).confirmedAt).toBeNull()
    await redeemToken(plugin(), { purpose: 'appointment-confirm', secret: token })
    expect((await contact()).confirmedAt).toBeInstanceOf(Date)
    // The codes go with the contact.
    await test.db.delete(tables.contacts)
    expect(await test.db.select().from(tables.codes)).toEqual([])
  })

  it('issues typed codes in the readable alphabet and reads back what a person types', async () => {
    const code = await issueCode(plugin(), { purpose: 'invite', subject: 'o1', expiresInMs: HOUR, length: 12 })
    expect(code).toHaveLength(12)
    expect([...code].every(char => CODE_ALPHABET.includes(char))).toBe(true)
    // Small letters, spaces and hyphens, o for 0 and l for 1.
    const typed = `${code.slice(0, 4)}-${code.slice(4, 8)} ${code.slice(8)}`.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l')
    expect(await peekCode(plugin(), { purpose: 'invite', secret: typed })).toEqual({ subject: 'o1', left: 1 })
    expect(await redeemCode(plugin(), { purpose: 'invite', secret: 'U!' })).toBeNull()
    expect(await redeemCode(plugin(), { purpose: 'invite', secret: typed })).toEqual({ subject: 'o1' })
    expect(await redeemCode(plugin(), { purpose: 'invite', secret: code })).toBeNull()
    await expect(issueCode(plugin(), { purpose: 'invite', subject: 'o1', expiresInMs: HOUR, length: 5 })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses a malformed purpose or lifetime', async () => {
    await expect(issueToken(plugin(), { purpose: 'Bad Purpose', subject: 'a1', expiresInMs: HOUR })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(issueToken(plugin(), { purpose: 'x', subject: 'a1', expiresInMs: 1000 })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps every code valid across a rotation of APP_SECRET, once the old secret is gone', async () => {
    const token = await issueToken(plugin(), { purpose: 'ticket', subject: 't1', expiresInMs: HOUR })
    vault = createVault(NEW_SECRET, 'shade:plugin-settings', [OLD_SECRET])
    const result = await rotateSecrets(base(), { keys: { current: NEW_SECRET, previous: [OLD_SECRET] }, plugins: [] })
    expect(result.complete).toBe(true)
    vault = createVault(NEW_SECRET, 'shade:plugin-settings')
    expect(await redeemToken(plugin(), { purpose: 'ticket', secret: token })).toEqual({ subject: 't1' })
    // Without the secret that sealed the key, it fails loudly instead of answering every code wrong.
    vault = createVault(OLD_SECRET, 'shade:plugin-settings')
    await expect(peekToken(plugin(), { purpose: 'ticket', secret: token })).rejects.toThrow(/APP_SECRET_PREVIOUS/)
  })

  it('purges the codes that no longer work after the retention period', async () => {
    const now = new Date()
    const earlier = new Date(now.getTime() - 3 * HOUR)
    await issueToken(plugin(), { purpose: 'x', subject: 'old', expiresInMs: HOUR }, earlier)
    const used = await issueToken(plugin(), { purpose: 'x', subject: 'used', expiresInMs: 10 * HOUR }, earlier)
    await redeemToken(plugin(), { purpose: 'x', secret: used }, earlier)
    await issueToken(plugin(), { purpose: 'x', subject: 'fresh', expiresInMs: HOUR }, now)
    const target = retentionTargets().find(entry => entry.key === 'codes')!
    expect(await target.purge!(test.db, new Date(now.getTime() - HOUR), now)).toBe(2)
    expect((await test.db.select().from(tables.codes)).map(row => row.subject)).toEqual(['fresh'])
  })
})
