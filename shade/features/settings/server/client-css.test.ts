import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { listAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { getPublicSite } from '../../publishing/server/public'
import { getClientCss, getTheme, updateClientCss, updateTheme } from './settings'
import { DEFAULT_THEME } from '../shared/theme'

describe.skipIf(!TEST_DATABASE_URL)('client CSS (decision 0018)', () => {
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

  const context = (role: 'admin' | 'editor'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: reason => void deploys.push(reason), flush: async () => {} },
    hooks: noopHooks
  })

  it('lets admins write CSS on top of the theme, and the site gets it', async () => {
    expect(await getClientCss(context('admin'))).toEqual({ css: '' })
    const css = '.site-header { border-bottom: 2px solid var(--color-primary); }'
    expect(await updateClientCss(context('admin'), { css })).toEqual({ css })
    expect(deploys).toEqual(['update custom CSS'])
    expect((await getPublicSite(context('admin'))).clientCss).toBe(css)
    // The theme itself is untouched, and saving the theme keeps the CSS.
    expect(await getTheme(context('admin'))).toEqual(DEFAULT_THEME)
    await updateTheme(context('admin'), { ...DEFAULT_THEME, radius: 12 })
    expect((await getClientCss(context('admin'))).css).toBe(css)

    // The same CSS again: no write, no rebuild.
    await updateClientCss(context('admin'), { css })
    expect(deploys).toEqual(['update custom CSS', 'update theme'])
    expect((await listAudit(context('admin'), { search: 'custom CSS' })).items).toHaveLength(1)
  })

  it('is for admins, and never closes its style element', async () => {
    await expect(updateClientCss(context('editor'), { css: 'a{}' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateClientCss(context('admin'), { css: 'a{}</STYLE><script>alert(1)</script>' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateClientCss(context('admin'), { css: 'a'.repeat(100_001) })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.db.$count(tables.theme)).toBe(0)
  })
})
