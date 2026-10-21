import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import * as tables from '../../../exports/tables'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { DEFAULT_SETTINGS } from '../shared/settings'
import { getPublicSettings, getSettings, updateSettings } from './settings'

/*
 * The site settings (decision 0005). The theme and the deploy webhook are the website plugin's (decision 0013): its
 * own table, and a secret setting of the plugin.
 */
describe.skipIf(!TEST_DATABASE_URL)('site settings', () => {
  let test: TestDatabase
  let deploys: string[]
  beforeEach(async () => {
    test = await createTestDatabase()
    deploys = []
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterEach(async () => {
    clearCollections()
    resetPermissions()
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' | 'ai' = 'admin'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: reason => void deploys.push(reason), flush: async () => {} },
    hooks: noopHooks
  })
  const expectCode = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code })

  it('keeps settings with defaults, audits and deploys only on change', async () => {
    expect(await getSettings(context())).toEqual(DEFAULT_SETTINGS)
    const updated = await updateSettings(context(), { siteName: 'Acme', defaultSeo: { titleTemplate: '%s | Acme' } as never })
    expect(updated).toMatchObject({ siteName: 'Acme', defaultSeo: { titleTemplate: '%s | Acme', description: '' } })
    await updateSettings(context(), { siteName: 'Acme' })
    await expectCode(updateSettings(context(), { defaultSeo: { titleTemplate: 'no placeholder' } as never }), 'VALIDATION')
    expect(deploys).toEqual(['update site settings'])
  })

  it('no longer keeps a deploy webhook or a Preview address: they are settings of a plugin', async () => {
    // Sent anyway (an old admin screen): dropped, never stored.
    await updateSettings(context(), { siteName: 'Voorbeeld', deployWebhookUrl: 'https://deploy.example.com/hook', previewUrl: 'https://preview.example.com' } as never)
    const settings = await getSettings(context())
    expect(settings.siteName).toBe('Voorbeeld')
    expect(settings).not.toHaveProperty('deployWebhookUrl')
    expect(settings).not.toHaveProperty('previewUrl')
    expect(JSON.stringify((await test.db.select().from(tables.settings))[0]!.values)).not.toContain('deploy.example.com')
  })

  it('lets every editor read the name, URL and languages, not the rest (decision 15)', async () => {
    await updateSettings(context(), { siteName: 'Voorbeeld', siteUrl: 'https://example.org' })
    await expectCode(getSettings(context('editor')), 'FORBIDDEN')
    const settings = await getPublicSettings(context('editor'))
    expect(settings).toMatchObject({ siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl' } })
    expect(settings).not.toHaveProperty('defaultSeo')
    expect(await getPublicSettings(context('ai'))).toMatchObject({ siteUrl: 'https://example.org' })
  })
})
