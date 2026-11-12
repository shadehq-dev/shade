import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * A published entry always has its published version (migration 0045, state machines audit): a database migrated up
 * to 0044 holding a published form with its version and a draft without one, then the migration. Both rows stay, and
 * the database refuses a published form without a version from then on, also when its version is deleted.
 */

const PUBLISHED = '11111111-1111-4111-8111-111111111111'
const DRAFT = '22222222-2222-4222-8222-222222222222'
const VERSION = '33333333-3333-4333-8333-333333333333'

describe.skipIf(!TEST_DATABASE_URL)('a published entry has its version (migration 0045)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0045_entries_published_version_check')
    await before.query(`insert into forms (id, status) values ('${PUBLISHED}', 'draft'), ('${DRAFT}', 'draft')`)
    await before.query(`insert into forms_versions (id, parent_id) values ('${VERSION}', '${PUBLISHED}')`)
    await before.query(`update forms set status = 'published', published_version_id = '${VERSION}', latest_version_id = '${VERSION}', published_at = now() where id = '${PUBLISHED}'`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('keeps the forms as they were', async () => {
    expect(await before.query(`select id, status, published_version_id from forms order by id`)).toEqual([
      { id: PUBLISHED, status: 'published', published_version_id: VERSION },
      { id: DRAFT, status: 'draft', published_version_id: null }
    ])
  })

  it('refuses a published form without its version', async () => {
    await expect(before.query(`update forms set status = 'published' where id = '${DRAFT}'`)).rejects.toThrow(/forms_published_version/)
    await expect(before.query(`update forms set published_version_id = null where id = '${PUBLISHED}'`)).rejects.toThrow(/forms_published_version/)
    // The version's foreign key sets null on delete, so the published version can't be deleted from under it.
    await expect(before.query(`delete from forms_versions where id = '${VERSION}'`)).rejects.toThrow(/forms_published_version/)
    // Unpublishing clears both, as unpublishEntry does.
    await before.query(`update forms set status = 'draft', published_version_id = null, published_at = null where id = '${PUBLISHED}'`)
    expect(await before.query(`select status from forms where id = '${PUBLISHED}'`)).toEqual([{ status: 'draft' }])
  })
})
