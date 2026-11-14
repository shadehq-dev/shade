import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { recordSuppression, watchedSuppressionsSince } from '../../../../features/email/server/suppressions.ts'
import { createEntry } from '../../../../features/entries/server/collections.ts'
import { registerContentModel } from '../../../../features/entries/server/content-model.ts'
// Registers forms as a watcher of addresses, as loading the forms feature does in the API.
import '../../../../features/forms/server/email-watch.ts'

/*
 * A form's notification addresses are the business's own inboxes (decision 0010 point 29.3): when one is blocked, the
 * `email-suppressed` alert names the form (never the address).
 */
describe.skipIf(!TEST_DATABASE_URL)('blocked form notification addresses', () => {
  let test: TestDatabase
  const at = new Date(Date.UTC(2026, 10, 1))

  const ctx = (): ServiceContext => ({
    db: test.db, log, trace, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }, hooks: noopHooks
  })
  const form = (title: string, notify: string | null) => createEntry(ctx(), 'forms', { data: { title, fields: [{ label: 'Naam', type: 'text', required: true }], notify } })

  beforeAll(() => {
    // The built-in collections (forms among them), as the API registers them at start.
    registerContentModel()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('names each form that notifies a blocked address, however the address is written in the list', async () => {
    await form('Contact', 'Info@Example.org; sales@example.org')
    await form('Offerte', 'sales@example.org,\ninfo@example.org')
    await form('Nieuwsbrief', 'nieuws@example.org')
    await form('Zonder melding', null)
    await recordSuppression(test.db, { kind: 'hard', address: 'info@example.org', source: 'smtp' }, at)
    expect((await watchedSuppressionsSince(test.db, at, at)).toSorted()).toEqual(['the form Contact', 'the form Offerte'])
  })

  it('names no form when no form notifies the blocked address', async () => {
    await form('Contact', 'info@example.org')
    await recordSuppression(test.db, { kind: 'complaint', address: 'someone@example.org', source: 'brevo' }, at)
    expect(await watchedSuppressionsSince(test.db, at, at)).toEqual([])
  })

  it('reads every form, past the first page of 100', async () => {
    for (let index = 0; index < 100; index++) await form(`Formulier ${index}`, 'nieuws@example.org')
    await form('Laatste', 'info@example.org')
    await recordSuppression(test.db, { kind: 'hard', address: 'info@example.org', source: 'smtp' }, at)
    expect(await watchedSuppressionsSince(test.db, at, at)).toEqual(['the form Laatste'])
  })
})
