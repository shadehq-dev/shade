import { readSiteSettings, SYSTEM_ACTOR_ID } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import * as settings from '../../../src/http/controllers/settings.ts'

describe.skipIf(!TEST_DATABASE_URL)('PATCH /api/settings', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The settings route as an admin, without rebuilds. */
  function app() {
    const ctx = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' }, via: 'admin', rebuild: { request: () => {}, flush: async () => {} }, hooks: { run: async () => {} } }
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('ctx', ctx as never)
        await next()
      })
      .onError(onError)
      .patch('/api/settings', settings.update)
  }
  const patch = (api: Hono<AppEnv>, data: unknown) =>
    api.request('/api/settings', { method: 'PATCH', body: JSON.stringify(data), headers: { 'content-type': 'application/json' } })

  it('changes only what was sent: saving the site name keeps the languages and their texts', async () => {
    const api = app()
    expect((await patch(api, {
      languages: { default: 'nl', others: [{ code: 'en', visible: true }] },
      defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: null },
      translations: { en: { siteName: 'Example' } }
    })).status).toBe(200)

    // What the Settings screen sends when only the name changed.
    expect((await patch(api, { siteName: 'Voorbeeld' })).status).toBe(200)
    const stored = await readSiteSettings(test.db)
    expect(stored).toMatchObject({ siteName: 'Voorbeeld', languages: { others: [{ code: 'en' }] }, defaultSeo: { titleTemplate: '%s · Voorbeeld' }, translations: { en: { siteName: 'Example' } } })
  })

  it('refuses malformed JSON', async () => {
    const response = await app().request('/api/settings', { method: 'PATCH', body: '{nope', headers: { 'content-type': 'application/json' } })
    expect(response.status).toBe(422)
  })
})
