import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { registerCollectionActions, resetPermissions } from '../../../../kernel/permissions.ts'
import { createEntry } from '../../../../features/entries/server/collections.ts'
import { builtinCollections, clearCollections, registerCollections } from '../../../../features/entries/shared/index.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { getLanguages, updateSettings } from '../../../../features/settings/server/settings.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe.skipIf(!TEST_DATABASE_URL)('site languages', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterEach(async () => {
    clearCollections()
    resetPermissions()
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | 'ai'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  it('starts with Dutch only and lets editors read the languages', async () => {
    expect(await getLanguages(context('editor'))).toEqual({ default: 'nl', others: [] })
    expect(await getLanguages(context('ai'))).toEqual({ default: 'nl', others: [] })
  })

  it('adds languages, hidden until made visible, each once', async () => {
    const admin = context('admin')
    await updateSettings(admin, { languages: { default: 'nl', others: [{ code: 'en', visible: false }, { code: 'de', visible: true }] } })
    expect(await getLanguages(context('editor'))).toEqual({ default: 'nl', others: [{ code: 'en', visible: false }, { code: 'de', visible: true }] })
    await expect(updateSettings(admin, { languages: { default: 'nl', others: [{ code: 'nl', visible: true }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateSettings(admin, { languages: { default: 'nl', others: [{ code: 'english', visible: true }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('fixes the default language once there is content', async () => {
    const admin = context('admin')
    await updateSettings(admin, { languages: { default: 'en', others: [] } })
    await createEntry(admin, 'forms', { data: { title: 'Contact' } })
    await expect(updateSettings(admin, { languages: { default: 'nl', others: [] } })).rejects.toMatchObject({ code: 'CONFLICT' })
    // Adding languages is still fine.
    await updateSettings(admin, { languages: { default: 'en', others: [{ code: 'nl', visible: false }] } })
  })
})
