import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { THEME_PRESETS } from '../../../../../modules/team/team/shared/appearance.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { getAppearance, setOwnAppearance, setTeamAppearance, updateSettings } from '../../../../../modules/settings/settings/server/settings.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

describe('the admin theme', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    resetPermissions()
    await test.drop()
  })

  const member = async (role: 'admin' | 'editor'): Promise<ServiceContext> => {
    const [row] = await test.owner.insert(tables.teamMembers).values({ email: `${role}@example.com`, name: role, role }).returning()
    return testContext(test.db, { actor: { ...testActor(role, role), id: row!.id } })
  }
  const expectCode = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code })

  it('falls back to the Sheet preset, then the team default, then their own theme', async () => {
    const admin = await member('admin')
    const editor = await member('editor')
    expect(await getAppearance(editor)).toMatchObject({ own: null, team: null, source: 'preset', theme: THEME_PRESETS.sheet })
    expect(await setTeamAppearance(admin, { theme: THEME_PRESETS.signal })).toMatchObject({ source: 'team', theme: THEME_PRESETS.signal })
    expect(await getAppearance(editor)).toMatchObject({ source: 'team', theme: THEME_PRESETS.signal })
    expect(await setOwnAppearance(editor, { theme: THEME_PRESETS.console })).toMatchObject({ source: 'own', theme: THEME_PRESETS.console, team: THEME_PRESETS.signal })
    expect(await getAppearance(admin)).toMatchObject({ source: 'team' })
    expect(await setOwnAppearance(editor, { theme: null })).toMatchObject({ source: 'team' })
  })

  it('lets the team default be saved only with the settings permission', async () => {
    const editor = await member('editor')
    await expectCode(setTeamAppearance(editor, { theme: THEME_PRESETS.signal }), 'FORBIDDEN')
    expect(await getAppearance(editor)).toMatchObject({ team: null })
  })

  it('refuses a theme that is hard to read, on either level', async () => {
    const admin = await member('admin')
    const pale = { ...THEME_PRESETS.sheet, accent: '#ffd400' }
    await expectCode(setOwnAppearance(admin, { theme: pale }), 'VALIDATION')
    await expectCode(setTeamAppearance(admin, { theme: pale }), 'VALIDATION')
  })

  it('is written only by its own route, never by a settings update', async () => {
    const admin = await member('admin')
    await updateSettings(admin, { siteName: 'Acme', teamTheme: THEME_PRESETS.signal } as never)
    expect(await getAppearance(admin)).toMatchObject({ team: null })
    await setTeamAppearance(admin, { theme: THEME_PRESETS.signal })
    await updateSettings(admin, { siteName: 'Acme BV' })
    expect(await getAppearance(admin)).toMatchObject({ team: THEME_PRESETS.signal })
  })
})
