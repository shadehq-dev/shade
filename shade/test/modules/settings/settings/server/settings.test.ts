import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { MAIN_TENANT, scopedDb } from '../../../../../kernel/data/scoped.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { registerCollectionActions } from '../../../../../modules/content/entries/shared/permissions.ts'
import { builtinCollections, clearCollections, registerCollections } from '../../../../../modules/content/entries/shared/index.ts'
import { DEFAULT_SETTINGS } from '../../../../../modules/settings/settings/shared/settings.ts'
import { getPublicSettings, getSettings, readLanguages, readSiteSettings, updateSettings, withSettingsRead } from '../../../../../modules/settings/settings/server/settings.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The site settings (decision 0008). The theme and the build hook are the website module's (decision 0012): its
 * own table, and a secret setting of the module.
 */
describe('site settings', () => {
  let test: TestDatabase
  let rebuilds: string[]
  beforeEach(async () => {
    test = await createTestDatabase()
    rebuilds = []
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterEach(async () => {
    clearCollections()
    resetPermissions()
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | 'ai' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role, role),
    rebuild: { request: reason => void rebuilds.push(reason), flush: async () => {} }
  })
  const expectCode = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code })

  it('keeps settings with defaults, audits and rebuilds only on change', async () => {
    expect(await getSettings(context())).toEqual({ ...DEFAULT_SETTINGS, updatedAt: null })
    const updated = await updateSettings(context(), { siteName: 'Acme', defaultSeo: { titleTemplate: '%s | Acme' } })
    expect(updated).toMatchObject({ siteName: 'Acme', defaultSeo: { titleTemplate: '%s | Acme', description: '' } })
    await updateSettings(context(), { siteName: 'Acme' })
    await expectCode(updateSettings(context(), { defaultSeo: { titleTemplate: 'no placeholder' } }), 'VALIDATION')
    expect(rebuilds).toEqual(['update site settings'])
  })

  it('takes any one field of the SEO defaults alone and keeps the others', async () => {
    await updateSettings(context(), { defaultSeo: { titleTemplate: '%s | Acme', description: 'Over Acme' } })
    const image = { mediaId: '11111111-1111-4111-8111-111111111111' }
    expect((await updateSettings(context(), { defaultSeo: { image } })).defaultSeo).toEqual({ titleTemplate: '%s | Acme', description: 'Over Acme', image })
    expect((await getSettings(context())).defaultSeo).toEqual({ titleTemplate: '%s | Acme', description: 'Over Acme', image })
  })

  it('keeps the stored fields that fit when one no longer does, and never saves its default over it unseen', async () => {
    // A time zone this runtime's ICU does not know (after a Node upgrade, say), beside fields that still fit.
    const stored = { ...DEFAULT_SETTINGS, siteName: 'Acme', siteUrl: 'https://acme.example.org', languages: { default: 'en', others: [] }, timeZone: 'Mars/Olympus_Mons' }
    await test.owner.insert(tables.settings).values({ id: 1, values: stored })
    expect(await getSettings(context())).toMatchObject({ siteName: 'Acme', siteUrl: 'https://acme.example.org', languages: { default: 'en' }, timeZone: 'Europe/Amsterdam' })
    // Another change leaves the time zone stored as it was; only setting it replaces it.
    await updateSettings(context(), { siteName: 'Acme BV' })
    expect((await test.owner.select().from(tables.settings))[0]!.values).toMatchObject({ siteName: 'Acme BV', siteUrl: 'https://acme.example.org', timeZone: 'Mars/Olympus_Mons' })
    await updateSettings(context(), { timeZone: 'Europe/London' })
    expect((await test.owner.select().from(tables.settings))[0]!.values).toMatchObject({ siteName: 'Acme BV', timeZone: 'Europe/London' })
  })

  it('no longer keeps a build hook or a Preview address: they are settings of a module', async () => {
    // Sent anyway (an old admin screen): dropped, never stored.
    await updateSettings(context(), { siteName: 'Voorbeeld', buildHookUrl: 'https://deploy.example.com/hook', previewUrl: 'https://preview.example.com' } as never)
    const settings = await getSettings(context())
    expect(settings.siteName).toBe('Voorbeeld')
    expect(settings).not.toHaveProperty('buildHookUrl')
    expect(settings).not.toHaveProperty('previewUrl')
    expect(JSON.stringify((await test.owner.select().from(tables.settings))[0]!.values)).not.toContain('deploy.example.com')
  })

  it('lets every editor read the name, URL and languages, not the rest (decision 15)', async () => {
    await updateSettings(context(), { siteName: 'Voorbeeld', siteUrl: 'https://example.org' })
    await expectCode(getSettings(context('editor')), 'FORBIDDEN')
    const settings = await getPublicSettings(context('editor'))
    expect(settings).toMatchObject({ siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl' } })
    expect(settings).not.toHaveProperty('defaultSeo')
    expect(await getPublicSettings(context('ai'))).toMatchObject({ siteUrl: 'https://example.org' })
  })

  // Read and publish speed RP4: the API reads the settings row once per request, not once per service that asks.
  describe('read once per request', () => {
    /** Counts the SELECTs of the settings row while `work` runs. */
    async function reads(work: () => Promise<unknown>): Promise<number> {
      let count = 0
      const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
      client.options.debug = (_connection, query) => {
        if (/^select .* from "settings"/.test(query.trim())) count++
      }
      try {
        await work()
      } finally {
        client.options.debug = undefined
      }
      return count
    }

    it('reads the row once in a request, however many services ask, and every time outside one', async () => {
      await updateSettings(context(), { siteName: 'Acme' })
      expect(await reads(() => withSettingsRead(async () => {
        expect((await readSiteSettings(test)).siteName).toBe('Acme')
        expect((await readLanguages(test)).default).toBe(DEFAULT_SETTINGS.languages.default)
        await readSiteSettings(test)
      }))).toBe(1)
      expect(await reads(async () => {
        await readSiteSettings(test)
        await readSiteSettings(test)
      })).toBe(2)
    })

    it('reads again in a transaction, and after a change in the same request', async () => {
      await withSettingsRead(async () => {
        expect((await readSiteSettings(test)).siteName).toBe(DEFAULT_SETTINGS.siteName)
        expect(await reads(() => test.db.transaction(tx => readSiteSettings({ db: tx })))).toBe(1)
        await updateSettings(context(), { siteName: 'Acme' })
        expect((await readSiteSettings(test)).siteName).toBe('Acme')
      })
    })

    it('shares the read with a read-only transaction (the request’s, a module’s read model)', async () => {
      await withSettingsRead(async () => {
        await readSiteSettings(test)
        const reader = scopedDb(test.db, { owner: 'package:shop', tenant: MAIN_TENANT })
        expect(await reads(() => reader.transaction(async (tx) => {
          await readSiteSettings({ db: Object.create(tx) as typeof tx })
        }, { accessMode: 'read only' }))).toBe(0)
        // A read-write one reads the row itself.
        expect(await reads(() => reader.transaction(tx => readSiteSettings({ db: tx })))).toBe(1)
      })
    })

    it('sees a change made by another request in the next one', async () => {
      await withSettingsRead(async () => {
        expect((await readSiteSettings(test)).siteName).toBe(DEFAULT_SETTINGS.siteName)
      })
      await withSettingsRead(() => updateSettings(context(), { siteName: 'Acme' }))
      await withSettingsRead(async () => {
        expect((await readSiteSettings(test)).siteName).toBe('Acme')
      })
    })
  })
})
