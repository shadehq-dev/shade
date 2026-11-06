import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { loadDevPlugins } from '../../../kernel/plugins/dev'
import { validatePlugin } from '../../../kernel/plugins/loader'
import { buildPluginPackage } from '../../tools/package'
import { SHADE_VERSION } from '../../../kernel/version'
import { createPluginRepository } from '../../tools/template'

// Inside the repository, so the new plugin's imports of the SDK resolve as they do in the workspace.
const scratch = fileURLToPath(new URL('../../../.data/template-test', import.meta.url))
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

  it('depends on the published SDK of this SHADE version from the registry it is given, else on the workspace’s, never on the public npm registry (decision 0020)', () => {
    const sdkOf = (dir: string) => (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@shadestack/plugin-sdk']
    // No registry given: a bare range would be looked up on the public registry, where anyone may publish the name.
    const dir = join(scratch, 'shade-plugin-opening-times')
    expect(sdkOf(dir)).toBe('workspace:^')
    expect(existsSync(join(dir, '.npmrc'))).toBe(false)
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toContain('`workspace:^`')
    // With one: the published SDK of this version, from there only, and a token from the environment, never written down.
    const withRegistry = join(scratch, 'shade-plugin-registry')
    expect(createPluginRepository('opening-hours', withRegistry, { registry: 'https://packages.example.org/npm' })).toContain('.npmrc')
    expect(sdkOf(withRegistry)).toBe(`^${SHADE_VERSION}`)
    expect(readFileSync(join(withRegistry, '.npmrc'), 'utf8')).toBe('@shadestack:registry=https://packages.example.org/npm/\n//packages.example.org/npm/:_authToken=${SHADE_REGISTRY_TOKEN}\n')
    expect(() => createPluginRepository('opening-hours', join(scratch, 'plain-http'), { registry: 'http://packages.example.org/' })).toThrow(/https:\/\//)
    expect(existsSync(join(scratch, 'plain-http'))).toBe(false)
  })

  it('gives the texts in both languages, with the same keys', () => {
    const dir = join(scratch, 'shade-plugin-opening-times')
    const keys = (language: string) => Object.keys(JSON.parse(readFileSync(join(dir, `admin/locales/${language}.json`), 'utf8')).openingTimes as object).sort()
    expect(keys('nl')).toEqual(keys('en'))
  })

  it('refuses a name a plugin may not have, and an existing folder', () => {
    expect(() => createPluginRepository('Opening Times', join(scratch, 'bad'))).toThrow(/kebab-case/)
    expect(() => createPluginRepository('media', join(scratch, 'core'))).toThrow(/reserved/)
    expect(existsSync(join(scratch, 'bad'))).toBe(false)
    expect(() => createPluginRepository('opening-times', join(scratch, 'shade-plugin-opening-times'))).toThrow(/already exists/)
  })
}, 60_000)
