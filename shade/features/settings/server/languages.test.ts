import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { createEntry } from '../../entries/server/collections'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { getLanguages, getSettings, updateSettings } from './settings'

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
    actor: { id: SYSTEM_ACTOR_ID, role, name: role },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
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

  it('reads an older single `locale` as the default language', async () => {
    await test.db.insert(tables.settings).values({ id: 1, values: { siteName: 'Old', siteUrl: 'https://old.example', locale: 'en-GB', defaultSeo: { titleTemplate: '%s' } } as never })
    expect((await getSettings(context('admin'))).languages).toEqual({ default: 'en', others: [] })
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
