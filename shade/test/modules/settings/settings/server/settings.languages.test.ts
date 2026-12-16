import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { createEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { checkedLocale, getLanguages, getSettings, updateSettings } from '../../../../../modules/settings/settings/server/settings.ts'
import { entryProbePostsVersions } from '../../../../testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'
import { loadEntryProbe, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../../testing/interleave.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

describe('site languages', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
  })
  afterEach(async () => {
    resetEntryProbe()
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | 'ai'): ServiceContext => testContext(test.db, { actor: testActor(role, role) })

  it('starts with Dutch only and lets editors read the languages', async () => {
    expect(await getLanguages(context('editor'))).toEqual({ default: 'nl', others: [] })
    expect(await getLanguages(context('ai'))).toEqual({ default: 'nl', others: [] })
  })

  it('checks a requested language: none or the default reads the default, another of the site\'s languages (hidden too) is kept, any other is refused', async () => {
    await updateSettings(context('admin'), { languages: { default: 'nl', others: [{ code: 'en', visible: false }] } })
    expect(await checkedLocale(test, undefined)).toBeUndefined()
    expect(await checkedLocale(test, '')).toBeUndefined()
    expect(await checkedLocale(test, 'nl')).toBeUndefined()
    expect(await checkedLocale(test, 'en')).toBe('en')
    await expect(checkedLocale(test, 'de')).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'locale', message: '"de" is not one of the site\'s languages' }] })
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
    await createEntry(admin, 'entry-probe-posts', { data: { title: 'Contact', slug: 'contact', date: '2026-11-01' } })
    await expect(updateSettings(admin, { languages: { default: 'nl', others: [] } })).rejects.toMatchObject({ code: 'CONFLICT' })
    // Adding languages is still fine.
    await updateSettings(admin, { languages: { default: 'en', others: [{ code: 'nl', visible: false }] } })
  })

  it('fixes the default language also against a first entry being created at that moment (the concurrency pass)', async () => {
    const admin = context('admin')
    await updateSettings(admin, { languages: { default: 'en', others: [] } })
    // The first entry is held once its row is written, before its first version and its commit; meanwhile an admin
    // changes the default language.
    const held = hold()
    const creating = createEntry(contextBeforeQuery(admin, 'insert', entryProbePostsVersions, held.wait), 'entry-probe-posts', { data: { title: 'Contact', slug: 'contact', date: '2026-11-01' } })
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
