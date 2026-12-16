import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, publishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { readModuleModel } from '../../../../../modules/delivery/content-delivery/server/public.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../../../testing/context.ts'
import probe from '../../../../testing/fixtures/modules/read-probe/module.ts'

/* The `read-probe` fixture (decision 0002 point 2): a module's read model on the content API through the public SDK. */

describe('read-probe: a plugin\'s read model', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test, { plugins: [probe] })
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })
  const context = (): ServiceContext => testContext(test.db)
  /** A site's read token, as the read API's middleware makes its context. */
  const token = () => testContext(test.db, { actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site build', token: { kind: 'read', actions: [] } } })

  it('serves what is published, never a draft, to a read token', async () => {
    const live = await createEntry(context(), POSTS, { data: { title: 'Open dag', slug: 'open-dag' } })
    await publishEntry(context(), POSTS, live.id, {})
    await createEntry(context(), POSTS, { data: { title: 'Nog niet', slug: 'nog-niet' } })
    expect(await readModuleModel(token(), '/read-probe/titles')).toEqual(['Open dag'])
  })
})
