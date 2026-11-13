import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { registerCollectionActions, resetPermissions } from '../../../../kernel/permissions.ts'
import { createEntry } from '../../../../features/entries/server/collections.ts'
import { builtinCollections, clearCollections, registerCollections } from '../../../../features/entries/shared/index.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { getLanguages, getSettings, updateSettings } from '../../../../features/settings/server/settings.ts'
import { forms } from '../../../../features/entries/server/collections.generated.sql.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../testing/interleave.ts'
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

  it('fixes the default language also against a first entry being created at that moment (the concurrency pass)', async () => {
    const admin = context('admin')
    await updateSettings(admin, { languages: { default: 'en', others: [] } })
    // The first entry is held just before it is stored; meanwhile an admin changes the default language.
    const held = hold()
    const creating = createEntry(contextBeforeQuery(admin, 'insert', forms, held.wait), 'forms', { data: { title: 'Contact' } })
    await held.reached
    const changing = updateSettings(admin, { languages: { default: 'nl', others: [] } })
    await waitingOrSettled(test.db, changing)
    held.release()
    await creating
    // The change waited for the entry, then saw it: refused, and the entry's text stays in the default language.
    await expect(changing).rejects.toMatchObject({ code: 'CONFLICT', key: 'settings.errors.defaultLanguageLocked' })
    expect((await getLanguages(admin)).default).toBe('en')
  })

  it('refuses languages or translations saved from settings someone changed meanwhile (the concurrency pass)', async () => {
    const admin = context('admin')
    // Two admins open the settings; both forms have what was there then.
    const { updatedAt: base } = await getSettings(admin)
    expect(base).toBeNull()
    await updateSettings(admin, { baseUpdatedAt: base, languages: { default: 'nl', others: [{ code: 'de', visible: true }] } })
    // The second, from the form loaded before, would drop German: refused, and German stays.
    await expect(updateSettings(admin, { baseUpdatedAt: base, languages: { default: 'nl', others: [{ code: 'fr', visible: true }] } }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    await expect(updateSettings(admin, { baseUpdatedAt: base, translations: { de: { siteName: 'Beispiel' } } }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await getLanguages(admin)).others).toEqual([{ code: 'de', visible: true }])
    // The site's name is one value: a save of it alone is not refused for what the other card changed.
    await updateSettings(admin, { baseUpdatedAt: base, siteName: 'Voorbeeld' })
    // With the settings as they are now, French is added beside German.
    const now = await getSettings(admin)
    await updateSettings(admin, { baseUpdatedAt: now.updatedAt, languages: { default: 'nl', others: [...now.languages.others, { code: 'fr', visible: true }] } })
    expect((await getLanguages(admin)).others).toEqual([{ code: 'de', visible: true }, { code: 'fr', visible: true }])
  })
})
