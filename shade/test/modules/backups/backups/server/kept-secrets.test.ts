import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { confirmKeptSecretsCopy, readKeptSecretsCopy } from '../../../../../modules/backups/backups/server/kept-secrets.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { testContext } from '../../../../testing/context.ts'

/* The owner's confirmation that a copy of APP_SECRET and the backup key is kept apart from the server (decision 0004 point 17). */

describe('the confirmed copy of the kept secrets', () => {
  let test: TestDatabase
  const owner: Actor = { id: '00000000-0000-4000-8000-0000000000a1', role: 'admin', name: 'Owner' }
  const editor: Actor = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Ed' }
  const FIRST = 'a'.repeat(64)
  const OTHER = 'b'.repeat(64)
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.teamMembers).values({ id: owner.id, email: 'owner@example.org', name: 'Owner', role: 'admin' })
  })
  afterEach(async () => {
    await test.drop()
  })
  const audited = () => test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.targetType, 'kept-secrets'))

  it('is not confirmed until the owner confirms it, is audited, and stops counting once the secrets change', async () => {
    expect(await readKeptSecretsCopy(test, FIRST)).toEqual({ known: true, confirmed: false, confirmedAt: null })
    const confirmed = await confirmKeptSecretsCopy(testContext(test.db, { actor: owner }), FIRST)
    expect(confirmed).toMatchObject({ known: true, confirmed: true })
    expect(confirmed.confirmedAt).toMatch(/^\d{4}-/)
    const [entry] = await audited()
    expect(entry).toMatchObject({ action: 'settings.update', actorId: owner.id, targetId: 'kept-secrets' })
    // Only the hash is stored.
    expect((await test.owner.select().from(tables.backupSecretsCopy))[0]).toMatchObject({ fingerprint: FIRST, confirmedBy: owner.id })
    // The same values again: nothing new to audit.
    await confirmKeptSecretsCopy(testContext(test.db, { actor: owner }), FIRST)
    expect(await audited()).toHaveLength(1)
    // New secrets (a new server, or a restore of another instance's): not confirmed for them.
    expect(await readKeptSecretsCopy(test, OTHER)).toEqual({ known: true, confirmed: false, confirmedAt: null })
    // A container without the backup key cannot tell.
    expect(await readKeptSecretsCopy(test, null)).toEqual({ known: false, confirmed: false, confirmedAt: null })
  })

  it('is confirmed by an admin signed in themselves only: never an editor, a token, a module or nobody', async () => {
    await expect(confirmKeptSecretsCopy(testContext(test.db, { actor: editor }), FIRST)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(confirmKeptSecretsCopy(testContext(test.db, { actor: { ...owner, token: { kind: 'automation', actions: ['settings.update'] } } }), FIRST)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(confirmKeptSecretsCopy(testContext(test.db, { actor: { ...owner, token: { kind: 'mcp', actions: [] } } }), FIRST)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(confirmKeptSecretsCopy(testContext(test.db, { actor: { id: 'p', role: 'package', name: 'p', plugin: 'p' } }), FIRST)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(confirmKeptSecretsCopy(testContext(test.db, { actor: null }), FIRST)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(confirmKeptSecretsCopy(testContext(test.db, { actor: owner }), null)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await readKeptSecretsCopy(test, FIRST)).toMatchObject({ confirmed: false })
    expect(await audited()).toHaveLength(0)
  })
})
