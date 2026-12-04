import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { loadDevModules } from '../../../kernel/modules/dev.ts'
import { validateModule } from '../../../kernel/modules/loader.ts'
import { buildModulePackage } from '../../tools/package.ts'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { createModuleRepository } from '../../tools/template.ts'

// Inside the repository, so the new module's imports of the SDK resolve as they do in the workspace.
const scratch = fileURLToPath(new URL('../../../.data/template-test', import.meta.url))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('a new plugin repository (shade-module init)', () => {
  it('writes a plugin that loads in development mode, passes validation and packages', async () => {
    const dir = join(scratch, 'shade-module-opening-times')
    const written = createModuleRepository('opening-times', dir)
    expect(written).toEqual(expect.arrayContaining([
      'package.json', 'README.md', '.gitignore', 'tsconfig.json', 'module.ts', 'module.test.ts',
      'shared/schema.ts', 'server/routes.ts', 'server/service.ts', 'admin/OpeningTimesPage.vue',
      'admin/locales/en.json', 'admin/locales/nl.json'
    ]))

    const [loaded] = await loadDevModules([dir])
    expect(loaded?.plugin).toMatchObject({ name: 'opening-times', version: '0.1.0', shade: `^${SHADE_VERSION}` })
    expect(() => validateModule(loaded!.plugin)).not.toThrow()
    expect(loaded!.plugin.admin?.pages?.[0]?.path).toBe('/modules/opening-times/opening-times')

    const pkg = await buildModulePackage(dir)
    expect(Object.keys(pkg.files)).toEqual(expect.arrayContaining(['module.mjs', 'admin-dist/admin/OpeningTimesPage.mjs', 'admin-dist/style.css', 'admin/locales/nl.json', 'shared/schema.ts']))
  })

  it('depends on the SDK from npm in the SHADE range and needs no .npmrc (decision 0005)', () => {
    const dir = join(scratch, 'shade-module-opening-times')
    expect((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@shadestack/module-sdk']).toBe(`^${SHADE_VERSION}`)
    expect(existsSync(join(dir, '.npmrc'))).toBe(false)
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toContain(`depends on \`@shadestack/module-sdk\` ^${SHADE_VERSION} from npm`)
  })

  it('gives the texts in both languages, with the same keys', () => {
    const dir = join(scratch, 'shade-module-opening-times')
    const keys = (language: string) => Object.keys(JSON.parse(readFileSync(join(dir, `admin/locales/${language}.json`), 'utf8')).openingTimes as object).sort()
    expect(keys('nl')).toEqual(keys('en'))
  })

  it('refuses a name a plugin may not have, and an existing folder', () => {
    expect(() => createModuleRepository('Opening Times', join(scratch, 'bad'))).toThrow(/kebab-case/)
    expect(() => createModuleRepository('media', join(scratch, 'core'))).toThrow(/reserved/)
    expect(existsSync(join(scratch, 'bad'))).toBe(false)
    expect(() => createModuleRepository('opening-times', join(scratch, 'shade-module-opening-times'))).toThrow(/already exists/)
  })
}, 60_000)
