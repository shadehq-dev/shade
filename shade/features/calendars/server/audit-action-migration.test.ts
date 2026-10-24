import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../../../kernel/db/migration-testing'
import { TEST_DATABASE_URL } from '../../../kernel/db/testing'

/*
 * Calendars (migration 0021, decision 0010 point 8): a database migrated up to 0020, with audit entries as they were
 * written before, then the migration. `scheduling.hours.update` becomes `calendars.hours.update`; other actions and
 * the summaries stay.
 */

describe.skipIf(!TEST_DATABASE_URL)('scheduling.hours.update renamed to calendars.hours.update (migration 0021)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0021_calendars_audit_action_renamed')
    await before.query(`insert into audit_log (actor_name, action, target_type, target_id, summary, via) values
      ('Ada Admin', 'scheduling.hours.update', 'calendar', 'c1', 'Changed the opening hours of "Salon"', 'admin'),
      ('Ada Admin', 'settings.update', 'settings', null, 'Changed the site settings', 'admin')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('renames the action in the audit log, and nothing else', async () => {
    expect(await before.query(`select action, summary from audit_log order by action`)).toEqual([
      { action: 'calendars.hours.update', summary: 'Changed the opening hours of "Salon"' },
      { action: 'settings.update', summary: 'Changed the site settings' }
    ])
  })
})
