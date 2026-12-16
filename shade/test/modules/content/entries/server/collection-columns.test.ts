import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { loadEntryProbe, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'

/*
 * A published entry always has its published version (`publishedVersionCheck`, collection-columns.sql.ts; state
 * machines audit): the database refuses a published entry without one, also when its version is deleted.
 */

const PUBLISHED = '11111111-1111-4111-8111-111111111111'
const DRAFT = '22222222-2222-4222-8222-222222222222'
const VERSION = '33333333-3333-4333-8333-333333333333'

describe('a published entry has its version', () => {
  let test: TestDatabase
  const query = <T extends Record<string, unknown>>(text: string) => test.owner.$client.unsafe(text) as unknown as Promise<T[]>

  beforeAll(async () => {
    test = await createTestDatabase()
    // The entry-probe fixture's tables carry the check.
    await loadEntryProbe(test)
    await query(`insert into entry_probe_posts (id, status) values ('${PUBLISHED}', 'draft'), ('${DRAFT}', 'draft')`)
    await query(`insert into entry_probe_posts_versions (id, parent_id) values ('${VERSION}', '${PUBLISHED}')`)
    await query(`update entry_probe_posts set status = 'published', published_version_id = '${VERSION}', latest_version_id = '${VERSION}', published_at = now() where id = '${PUBLISHED}'`)
  })

  afterAll(async () => {
    resetEntryProbe()
    await test?.drop()
  })

  it('refuses a published entry without its version', async () => {
    await expect(query(`update entry_probe_posts set status = 'published' where id = '${DRAFT}'`)).rejects.toThrow(/entry_probe_posts_published_version/)
    await expect(query(`update entry_probe_posts set published_version_id = null where id = '${PUBLISHED}'`)).rejects.toThrow(/entry_probe_posts_published_version/)
    // The version's foreign key sets null on delete, so the published version can't be deleted from under it.
    await expect(query(`delete from entry_probe_posts_versions where id = '${VERSION}'`)).rejects.toThrow(/entry_probe_posts_published_version/)
    // Unpublishing clears both, as unpublishEntry does.
    await query(`update entry_probe_posts set status = 'draft', published_version_id = null, published_at = null where id = '${PUBLISHED}'`)
    expect(await query(`select status from entry_probe_posts where id = '${PUBLISHED}'`)).toEqual([{ status: 'draft' }])
  })
})
