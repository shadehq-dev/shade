import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../platform/db/testing'
import { noopHooks } from '../platform/hooks'
import { definePlugin } from '../platform/plugins/define'
import { setPluginSwitch } from '../platform/plugins/switch'
import { loadEntryProbe, resetEntryProbe } from '../platform/plugins/fixtures/entry-probe/testing'
import { SYSTEM_ACTOR_ID } from '../features/audit/server/audit'
import { getPublicPage, listPublicPages, listPublicRedirects } from './testing'

/*
 * The testing entry's names for the website's read models, deprecated since decision 0059 and kept by the contract
 * (0057): they read the route of whichever plugin that is on serves it, under that plugin's prefix, so core names no
 * plugin and no plugin's path prefix.
 */
const library = definePlugin({
  name: 'library',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a site\'s read models',
  uses: ['site.read'],
  read: {
    routes: [
      { path: '/pages', summary: 'Pages', handler: async () => ['library pages'] },
      { path: '/pages/by-slug', summary: 'One page', handler: async (_ctx, request) => ({ query: request.query }) },
      { path: '/redirects', summary: 'Redirects', handler: async () => ['library redirects'] }
    ]
  }
})

describe.skipIf(!TEST_DATABASE_URL)('the deprecated read helpers of the testing entry', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db, { plugins: [library] })
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })

  const token = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site build', readOnly: true },
    via: 'api',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  it('reads the read models of the plugin that serves them, under its prefix, while it is on', async () => {
    expect(await listPublicPages(token())).toEqual(['library pages'])
    expect(await getPublicPage(token(), 'over-ons', 'en')).toEqual({ query: { slug: 'over-ons', locale: 'en' } })
    expect(await listPublicRedirects(token())).toEqual(['library redirects'])
    setPluginSwitch(['entry-probe', 'library'], ['entry-probe'])
    await expect(listPublicPages(token())).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
