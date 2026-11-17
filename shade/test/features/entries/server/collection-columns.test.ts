import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'

/*
 * A published entry always has its published version (`publishedVersionCheck`, collection-columns.sql.ts; state
 * machines audit): the database refuses a published form without one, also when its version is deleted.
 */

const PUBLISHED = '11111111-1111-4111-8111-111111111111'
const DRAFT = '22222222-2222-4222-8222-222222222222'
const VERSION = '33333333-3333-4333-8333-333333333333'

describe.skipIf(!TEST_DATABASE_URL)('a published entry has its version', () => {
  let test: TestDatabase
  const query = <T extends Record<string, unknown>>(text: string) => test.db.$client.unsafe(text) as unknown as Promise<T[]>

  beforeAll(async () => {
    test = await createTestDatabase()
    await query(`insert into forms (id, status) values ('${PUBLISHED}', 'draft'), ('${DRAFT}', 'draft')`)
    await query(`insert into forms_versions (id, parent_id) values ('${VERSION}', '${PUBLISHED}')`)
    await query(`update forms set status = 'published', published_version_id = '${VERSION}', latest_version_id = '${VERSION}', published_at = now() where id = '${PUBLISHED}'`)
  })

  afterAll(async () => {
    await test?.drop()
  })

  it('refuses a published form without its version', async () => {
    await expect(query(`update forms set status = 'published' where id = '${DRAFT}'`)).rejects.toThrow(/forms_published_version/)
    await expect(query(`update forms set published_version_id = null where id = '${PUBLISHED}'`)).rejects.toThrow(/forms_published_version/)
    // The version's foreign key sets null on delete, so the published version can't be deleted from under it.
    await expect(query(`delete from forms_versions where id = '${VERSION}'`)).rejects.toThrow(/forms_published_version/)
    // Unpublishing clears both, as unpublishEntry does.
    await query(`update forms set status = 'draft', published_version_id = null, published_at = null where id = '${PUBLISHED}'`)
    expect(await query(`select status from forms where id = '${PUBLISHED}'`)).toEqual([{ status: 'draft' }])
  })
})
