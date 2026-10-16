import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { loadDevPlugins } from '../../platform/plugins/dev'
import { validatePlugin } from '../../platform/plugins/loader'
import { buildPluginPackage } from './package'
import { createPluginRepository } from './template'

// Inside the repository, so the new plugin's imports of the SDK resolve as they do in the workspace.
const scratch = fileURLToPath(new URL('../../.data/template-test', import.meta.url))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('a new plugin repository (shade-plugin init)', () => {
  it('writes a plugin that loads in development mode, passes validation and packages', async () => {
    const dir = join(scratch, 'shade-plugin-opening-times')
    const written = createPluginRepository('opening-times', dir)
    expect(written).toEqual(expect.arrayContaining([
      'package.json', 'README.md', '.gitignore', 'tsconfig.json', 'plugin.ts', 'plugin.test.ts',
      'shared/schema.ts', 'server/routes.ts', 'server/service.ts', 'admin/OpeningTimesPage.vue',
      'admin/locales/en.json', 'admin/locales/nl.json'
    ]))

    const [loaded] = await loadDevPlugins([dir])
    expect(loaded?.plugin).toMatchObject({ name: 'opening-times', version: '0.1.0', shade: '^0.1.0' })
    expect(() => validatePlugin(loaded!.plugin)).not.toThrow()
    expect(loaded!.plugin.admin?.pages?.[0]?.path).toBe('/plugins/opening-times/opening-times')

    const pkg = await buildPluginPackage(dir)
    expect(Object.keys(pkg.files)).toEqual(expect.arrayContaining(['plugin.mjs', 'admin-dist/admin/OpeningTimesPage.mjs', 'admin-dist/style.css', 'admin/locales/nl.json', 'shared/schema.ts']))
  })

  it('gives the texts in both languages, with the same keys', () => {
    const dir = join(scratch, 'shade-plugin-opening-times')
    const keys = (language: string) => Object.keys(JSON.parse(readFileSync(join(dir, `admin/locales/${language}.json`), 'utf8')).openingTimes as object).sort()
    expect(keys('nl')).toEqual(keys('en'))
  })

  it('refuses a name a plugin may not have, and an existing folder', () => {
    expect(() => createPluginRepository('Opening Times', join(scratch, 'bad'))).toThrow(/kebab-case/)
    expect(() => createPluginRepository('pages', join(scratch, 'core'))).toThrow(/reserved/)
    expect(existsSync(join(scratch, 'bad'))).toBe(false)
    expect(() => createPluginRepository('opening-times', join(scratch, 'shade-plugin-opening-times'))).toThrow(/already exists/)
  })
}, 60_000)
