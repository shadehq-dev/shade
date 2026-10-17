import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { DEFAULT_SETTINGS } from '../shared/settings'
import { DEFAULT_THEME } from '../shared/theme'
import { getPublicSettings, getSettings, getTheme, readSiteSettings, updateSettings, updateTheme } from './settings'

describe.skipIf(!TEST_DATABASE_URL)('theme and site settings', () => {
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

  it('keeps theme and settings with defaults, audits and deploys only on change', async () => {
    expect(await getTheme(context())).toEqual(DEFAULT_THEME)
    const theme = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#ff5500' } }
    await updateTheme(context(), theme)
    await updateTheme(context(), theme)
    expect((await getTheme(context())).colors.primary).toBe('#ff5500')
    await expectCode(updateTheme(context(), { ...theme, colors: { ...theme.colors, primary: 'red;}body{' } }), 'VALIDATION')

    expect(await getSettings(context())).toEqual(DEFAULT_SETTINGS)
    await updateSettings(context(), { deployWebhookUrl: 'https://coolify.example.com/hook?secret=1' })
    const updated = await updateSettings(context(), { siteName: 'Acme', defaultSeo: { titleTemplate: '%s | Acme' } as never })
    expect(updated).toMatchObject({ siteName: 'Acme', defaultSeo: { titleTemplate: '%s | Acme', description: '' } })
    await expectCode(updateSettings(context(), { defaultSeo: { titleTemplate: 'no placeholder' } as never }), 'VALIDATION')
    // The webhook change alone does not rebuild the site.
    expect(deploys).toEqual(['update theme', 'update site settings'])
  })

  it('never sends the deploy webhook to the browser, and keeps it when the mask comes back', async () => {
    await updateSettings(context(), { deployWebhookUrl: 'https://coolify.example.com/api/v1/deploy?uuid=abc&token=secret' })
    const shown = await getSettings(context())
    expect(shown.deployWebhookUrl).toBe('https://coolify.example.com/••••••••')
    expect(JSON.stringify(shown)).not.toContain('secret')

    // The settings screen saves its whole form: the mask means "unchanged".
    await updateSettings(context(), { siteName: 'Voorbeeld', deployWebhookUrl: shown.deployWebhookUrl })
    expect((await readSiteSettings(test.db)).deployWebhookUrl).toBe('https://coolify.example.com/api/v1/deploy?uuid=abc&token=secret')
    await updateSettings(context(), { deployWebhookUrl: null })
    expect((await getSettings(context())).deployWebhookUrl).toBeNull()
  })

  it('lets every editor read the name, URL and languages, not the rest (decision 15)', async () => {
    await updateSettings(context(), { siteName: 'Voorbeeld', siteUrl: 'https://example.org', deployWebhookUrl: 'https://coolify.example.com/hook?token=secret' })
    await expectCode(getSettings(context('editor')), 'FORBIDDEN')
    const settings = await getPublicSettings(context('editor'))
    expect(settings).toMatchObject({ siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl' } })
    expect(settings).not.toHaveProperty('deployWebhookUrl')
    expect(settings).not.toHaveProperty('defaultSeo')
    expect(await getPublicSettings(context('ai'))).toMatchObject({ siteUrl: 'https://example.org' })
  })
})
