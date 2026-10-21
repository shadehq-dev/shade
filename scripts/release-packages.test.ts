import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { closureOf, exportedAs, exportTarget, importedModules, LICENCE_TITLES, licenceFor, licenceProblems, packedProblems, releaseOptions, releasePackages, shadeVersion, stagePlan, stagePlans, stagedProblems, tarballPaths, workspacePackages } from './release-packages.mjs'

/*
 * The release of the SDK and the framework packages (decisions 0009, 0020; `pnpm release:packages`). Publishing needs
 * RG Digital's registry, so what is tested is how a package is staged and checked: on a small repository of its own
 * here, and on SHADE's own packages by the dry run (`pnpm release:packages --dry-run`).
 */

const repo = mkdtempSync(join(tmpdir(), 'shade-release-test-'))
afterAll(() => rmSync(repo, { recursive: true, force: true }))

function write(path: string, text: string) {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

// A core with a feature, an SDK inside it that reaches into core, and a framework package on core.
write('shade/platform/version.ts', 'export const SHADE_VERSION = \'0.4.0\'\n')
write('shade/package.json', json({ name: '@x/shade', version: '0.4.0', license: 'BUSL-1.1', private: true, type: 'module', exports: { './blocks': './blocks.ts' }, publishConfig: { access: 'restricted' }, dependencies: { 'zod': '^4.0.0', '@x/sdk': 'workspace:*' }, devDependencies: { vitest: '^5.0.0' } }))
write('shade/blocks.ts', 'import * as z from \'zod\'\nimport { helper } from \'./features/helper\'\n// import nothing from \'left-pad\'\nexport const blocks = [helper, z]\n')
write('shade/features/helper.ts', 'export const helper = \'import x from "not-a-module"\'\n')
write('shade/features/unused.ts', 'export const unused = 1\n')
write('shade/plugin-sdk/package.json', json({ name: '@x/sdk', version: '0.4.0', license: 'FSL-1.1-ALv2', private: true, type: 'module', exports: { './server': './server.ts', './site': './site.ts', './database': './database.ts' }, bin: { 'x-plugin': './bin/x.mjs' }, publishConfig: { access: 'restricted' }, dependencies: { tsx: '^4.0.0' } }))
// What the SDK reaches besides core: core's own entry point, and a repository script (no package's) with its setup.
write('shade/plugin-sdk/site.ts', 'export { blocks } from \'../blocks\'\n')
write('shade/plugin-sdk/database.ts', 'import { url } from \'../../scripts/db.mjs\'\nexport const setup = new URL(\'../../scripts/setup.ts\', import.meta.url)\nexport { url }\n')
write('scripts/db.mjs', 'export const url = \'postgres://localhost/test\'\n')
write('scripts/setup.ts', 'import { url } from \'./db.mjs\'\nexport default () => url\n')
write('shade/plugin-sdk/server.ts', 'export { helper } from \'../features/helper\'\nexport type { Thing } from \'./types\'\n')
write('shade/plugin-sdk/types.ts', 'export interface Thing { id: string }\n')
write('shade/plugin-sdk/bin/x.mjs', 'import { register } from \'tsx/esm/api\'\nregister()\nawait import(\'../cli.ts\')\n')
write('shade/plugin-sdk/cli.ts', 'import { readFileSync } from \'node:fs\'\nexport const theme = readFileSync(new URL(\'./theme.css\', import.meta.url), \'utf8\')\n')
write('shade/plugin-sdk/theme.css', ':root { color: red }\n')
write('shade/plugin-sdk/CHANGELOG.md', '# Changelog\n')
write('packages/client/package.json', json({ name: '@x/client', version: '0.4.0', license: 'FSL-1.1-ALv2', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: { access: 'restricted' }, dependencies: { '@x/shade': 'workspace:*' }, devDependencies: { 'left-pad': '^1.0.0' } }))
write('packages/client/src/index.ts', 'export { blocks } from \'@x/shade/blocks\'\nexport const pad = async () => (await import(\'left-pad\')).default\n')
write('packages/unpublished/package.json', json({ name: '@x/unpublished', version: '0.0.1', private: true, exports: { '.': './index.ts' } }))
write('packages/unpublished/index.ts', 'export {}\n')

describe('staging a package to publish', () => {
  it('reads imports from the syntax tree, never from comments or strings', () => {
    const code = [
      'import a from \'./a\'',
      'export { b } from \'@x/b/sub\'',
      'const c = await import(\'c\')',
      '// import d from \'d\'',
      'const e = "import e from \'e\'"',
      '/** `import(\'f\')` */',
      'const g = `${await import(\'g\')}`'
    ].join('\n')
    expect(importedModules(code).sort()).toEqual(['./a', '@x/b/sub', 'c', 'g'])
  })

  it('takes exactly the files its entry points reach, with the files they read beside them', () => {
    const { files, bare } = closureOf([join(repo, 'shade/plugin-sdk/server.ts'), join(repo, 'shade/plugin-sdk/bin/x.mjs')], repo)
    expect(files.map(file => file.slice(repo.length + 1).replaceAll('\\', '/'))).toEqual([
      'shade/features/helper.ts', 'shade/plugin-sdk/bin/x.mjs', 'shade/plugin-sdk/cli.ts', 'shade/plugin-sdk/server.ts', 'shade/plugin-sdk/theme.css', 'shade/plugin-sdk/types.ts'
    ])
    expect([...bare.keys()]).toEqual(['tsx'])
  })

  it('stages the SDK as its folder: core through core\'s package at SHADE\'s exact version, no core file in it (decision 0009)', () => {
    const workspace = workspacePackages(repo)
    const sdk = stagePlan(workspace.find(each => each.manifest.name === '@x/sdk')!, workspace, '0.4.0', 'https://packages.example.org/', repo)
    expect(sdk.problems).toEqual([])
    // Its own files where they are, a repository script copied in at its path; nothing of core.
    expect(sdk.files.map(file => file.to).sort()).toEqual(['CHANGELOG.md', 'bin/x.mjs', 'cli.ts', 'database.ts', 'scripts/db.mjs', 'scripts/setup.ts', 'server.ts', 'site.ts', 'theme.css', 'types.ts'])
    expect(sdk.files.some(file => file.from.replaceAll('\\', '/').includes('/shade/features/') || file.from.replaceAll('\\', '/').endsWith('/shade/blocks.ts'))).toBe(false)
    expect(sdk.copied).toEqual(['scripts/db.mjs', 'scripts/setup.ts'])
    // Core's files imported through core: by its exports where they give the file, else by its internal path.
    const rewrites = Object.fromEntries(sdk.files.filter(file => file.rewrites).map(file => [file.to, file.rewrites]))
    expect(rewrites).toEqual({
      'server.ts': [['../features/helper', '@x/shade/internal/features/helper']],
      'site.ts': [['../blocks', '@x/shade/blocks']],
      'database.ts': [['../../scripts/db.mjs', './scripts/db.mjs'], ['../../scripts/setup.ts', './scripts/setup.ts']]
    })
    expect(sdk.imports.map(({ specifier, provider, internal }) => ({ specifier, provider, internal }))).toEqual([
      { specifier: '@x/shade/internal/features/helper', provider: '@x/shade', internal: true },
      { specifier: '@x/shade/blocks', provider: '@x/shade', internal: false }
    ])
    expect(sdk.packageJson).toEqual({
      name: '@x/sdk',
      version: '0.4.0',
      license: 'FSL-1.1-ALv2',
      type: 'module',
      exports: { './server': './server.ts', './site': './site.ts', './database': './database.ts' },
      bin: { 'x-plugin': './bin/x.mjs' },
      dependencies: { '@x/shade': '0.4.0', 'tsx': '^4.0.0' },
      publishConfig: { access: 'restricted', registry: 'https://packages.example.org/' }
    })
  })

  it('stages core with the files the SDK imports from it, given by core\'s internal export, and finds nothing wrong with the pair', () => {
    const workspace = workspacePackages(repo)
    const plans = stagePlans(workspace.filter(each => each.manifest.publishConfig), workspace, '0.4.0', undefined, repo)
    const shade = plans.get('@x/shade')!
    expect(shade.packageJson.exports).toEqual({ './blocks': './blocks.ts', './internal/*': './*.ts' })
    expect(shade.files.map(file => file.to)).toEqual(['blocks.ts', 'features/helper.ts'])
    const sdk = plans.get('@x/sdk')!
    expect(packedProblems(sdk, sdk.files.map(file => file.to), plans, workspace, '0.4.0', repo)).toEqual([])
    expect(exportTarget(shade.packageJson.exports, './internal/features/helper')).toBe('./features/helper.ts')
    expect(exportedAs({ './site/*': './src/site/*', '.': './src/index.ts' }, 'src/site/Image.astro')).toBe('./site/Image.astro')
    expect(exportedAs({ './site/*': './src/site/*', '.': './src/index.ts' }, 'src/index.ts')).toBe('.')
    expect(exportedAs({ './site/*': './src/site/*' }, 'src/other.ts')).toBeNull()
  })

  it('refuses an SDK tarball that holds core\'s files, or doesn\'t depend on core at SHADE\'s exact version, or imports what core doesn\'t give', () => {
    const workspace = workspacePackages(repo)
    const plans = stagePlans(workspace.filter(each => each.manifest.publishConfig), workspace, '0.4.0', undefined, repo)
    const sdk = plans.get('@x/sdk')!
    // A mirror of core's files, as the SDK was staged before.
    const mirrored = { ...sdk, files: [...sdk.files, { from: join(repo, 'shade/features/helper.ts'), to: 'shade/features/helper.ts' }, { from: join(repo, 'shade/blocks.ts'), to: 'shade/blocks.ts' }] }
    expect(packedProblems(mirrored, mirrored.files.map(file => file.to), plans, workspace, '0.4.0', repo)).toEqual(['@x/sdk holds 2 files of @x/shade (shade/features/helper.ts, shade/blocks.ts): import them through @x/shade'])
    // Without the dependency, or with a range.
    const { '@x/shade': _core, ...others } = sdk.packageJson.dependencies as Record<string, string>
    for (const dependencies of [others, { ...others, '@x/shade': '^0.4.0' }]) {
      const loose = { ...sdk, packageJson: { ...sdk.packageJson, dependencies } }
      const problems = packedProblems(loose, sdk.files.map(file => file.to), plans, workspace, '0.4.0', repo)
      expect(problems).toHaveLength(2)
      expect(problems[0]).toMatch(/^@x\/sdk imports @x\/shade\/internal\/features\/helper but depends on @x\/shade (not at all|\^0\.4\.0), not on SHADE's version 0\.4\.0 exactly$/)
    }
    // A core staged without the files the SDK imports.
    const bare = new Map(plans)
    bare.set('@x/shade', stagePlan(workspace.find(each => each.manifest.name === '@x/shade')!, workspace, '0.4.0', undefined, repo))
    expect(packedProblems(sdk, sdk.files.map(file => file.to), bare, workspace, '0.4.0', repo)).toEqual(['@x/sdk imports @x/shade/internal/features/helper, which @x/shade as published doesn\'t give'])
  })

  it('stages SHADE\'s own SDK without core\'s files, depending on @shadestack/core at SHADE\'s version exactly', () => {
    const shadeRepo = fileURLToPath(new URL('..', import.meta.url))
    const workspace = workspacePackages(shadeRepo)
    const version = shadeVersion(shadeRepo)
    // The SDK and the packages it imports through: reading their files with TypeScript takes seconds.
    const releasing = workspace.filter(each => ['@shadestack/core', '@shadestack/plugin-sdk', '@shadestack/astro'].includes(each.manifest.name as string))
    const plans = stagePlans(releasing, workspace, version, undefined, shadeRepo)
    const sdk = plans.get('@shadestack/plugin-sdk')!
    expect(sdk.problems).toEqual([])
    expect(sdk.packageJson.dependencies).toMatchObject({ '@shadestack/core': version })
    const core = join(shadeRepo, 'shade')
    const inSdk = join(shadeRepo, 'shade', 'plugin-sdk')
    expect(sdk.files.filter(file => file.from.startsWith(core) && !file.from.startsWith(inSdk)).map(file => file.to)).toEqual([])
    expect(sdk.files.filter(file => file.to.startsWith('shade/') || file.to.startsWith('packages/'))).toEqual([])
    expect(sdk.imports.filter(entry => entry.provider === '@shadestack/core').length).toBeGreaterThan(20)
    expect(packedProblems(sdk, sdk.files.map(file => file.to), plans, workspace, version, shadeRepo)).toEqual([])
  }, 60_000)

  it('stages a package within its folder as it is, a workspace dependency at its version, and refuses what it does not declare', () => {
    const workspace = workspacePackages(repo)
    const shade = stagePlan(workspace.find(each => each.manifest.name === '@x/shade')!, workspace, '0.4.0', undefined, repo)
    expect(shade.copied).toEqual([])
    expect(shade.files.map(file => file.to)).toEqual(['blocks.ts', 'features/helper.ts'])
    expect(shade.packageJson.dependencies).toEqual({ zod: '^4.0.0' })

    const client = stagePlan(workspace.find(each => each.manifest.name === '@x/client')!, workspace, '0.4.0', undefined, repo)
    expect(client.packageJson.dependencies).toEqual({ '@x/shade': '0.4.0' })
    expect(client.problems).toEqual(['packages/client/src/index.ts imports left-pad, which @x/client does not depend on (only a devDependency, or none)'])
  })

  it('refuses a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package', () => {
    write('packages/client/package.json', json({ name: '@x/client', version: '0.3.9', license: 'FSL-1.1-ALv2', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: {}, dependencies: { '@x/shade': 'workspace:*', '@x/unpublished': 'workspace:*' } }))
    write('packages/client/src/index.ts', 'export { blocks } from \'@x/shade/blocks\'\nexport * from \'@x/unpublished\'\n')
    const workspace = workspacePackages(repo)
    expect(stagePlan(workspace.find(each => each.manifest.name === '@x/client')!, workspace, '0.4.0', undefined, repo).problems).toEqual([
      '@x/client is 0.3.9; SHADE is 0.4.0, and its packages move with it',
      '@x/client depends on @x/unpublished, which is not published (no publishConfig)'
    ])
    const stage = join(repo, 'staged')
    mkdirSync(join(stage, 'src'), { recursive: true })
    writeFileSync(join(stage, 'src/index.ts'), 'export * from \'../../elsewhere\'\nimport \'undeclared\'\n')
    expect(stagedProblems(stage, { name: '@x/client', dependencies: { zod: 'workspace:*' } })).toEqual([
      '@x/client: src/index.ts imports ../../elsewhere, which is not in the package',
      '@x/client: src/index.ts imports undeclared, which it does not depend on',
      '@x/client: its package.json still says workspace:'
    ])
  })

  it('lists what a tarball holds', () => {
    const entry = (name: string, body: string) => {
      const header = Buffer.alloc(512)
      header.write(name, 0)
      header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
      header.write('0', 156)
      const data = Buffer.alloc(Math.ceil(body.length / 512) * 512)
      data.write(body)
      return [header, data]
    }
    const tarball = join(repo, 'test.tgz')
    writeFileSync(tarball, gzipSync(Buffer.concat([...entry('package/package.json', '{}'), ...entry('package/src/index.ts', 'x'.repeat(700)), Buffer.alloc(1024)])))
    expect(tarballPaths(tarball)).toEqual(['package/package.json', 'package/src/index.ts'])
  })

  it('publishes only to an https registry it is given', () => {
    expect(() => releasePackages({ dryRun: false, repo })).toThrow('Publishing needs the registry')
    expect(() => releasePackages({ dryRun: false, registry: 'http://packages.example.org/', repo })).toThrow('must be an https:// address')
  })

  it('is a dry run unless told to publish, whatever registry the environment names', () => {
    const env = { SHADE_REGISTRY_URL: 'https://packages.example.org/' }
    expect(releaseOptions([], env)).toEqual({ dryRun: true, registry: 'https://packages.example.org/' })
    expect(releaseOptions(['--dry-run'], env)).toEqual({ dryRun: true, registry: 'https://packages.example.org/' })
    expect(releaseOptions(['--registry', 'https://other.example.org/'], {})).toEqual({ dryRun: true, registry: 'https://other.example.org/' })
    expect(releaseOptions(['--publish'], env)).toEqual({ dryRun: false, registry: 'https://packages.example.org/' })
    expect(() => releaseOptions(['--publish', '--dry-run'], env)).toThrow('not both')
    expect(() => releaseOptions(['--pubish'], env)).toThrow('Unknown argument --pubish')
  })
})

describe('licences (decision 0020)', () => {
  const shadeRepo = fileURLToPath(new URL('..', import.meta.url))
  // A workspace of its own: the root, core, the SDK inside it, a framework package, an app.
  const licensed = mkdtempSync(join(tmpdir(), 'shade-licence-test-'))
  afterAll(() => rmSync(licensed, { recursive: true, force: true }))
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(licensed, path)), { recursive: true })
    writeFileSync(join(licensed, path), text)
  }
  const fsl = `${LICENCE_TITLES['FSL-1.1-ALv2']}\n\nThe FSL's terms.\n`
  const setUp = () => {
    rmSync(licensed, { recursive: true, force: true })
    put('pnpm-workspace.yaml', 'packages:\n  - apps/*\n  - packages/*\n  - shade\n  - shade/plugin-sdk\n\nonlyBuiltDependencies:\n  - esbuild\n')
    put('package.json', json({ name: 'x', license: 'BUSL-1.1' }))
    put('LICENSE.md', `${LICENCE_TITLES['BUSL-1.1']}\n\nThe BSL's terms.\n`)
    put('shade/package.json', json({ name: '@x/shade', license: 'BUSL-1.1' }))
    put('apps/api/package.json', json({ name: '@x/api', license: 'BUSL-1.1' }))
    put('shade/plugin-sdk/package.json', json({ name: '@x/sdk', license: 'FSL-1.1-ALv2' }))
    put('shade/plugin-sdk/LICENSE.md', fsl)
    put('packages/client/package.json', json({ name: '@x/client', license: 'FSL-1.1-ALv2' }))
    put('packages/client/LICENSE.md', fsl.replace(/\n/g, '\r\n'))
  }

  it('core, the apps and the root are BUSL-1.1, the SDK and the framework packages FSL-1.1-ALv2', () => {
    expect(['.', 'apps/api', 'apps/admin', 'e2e', 'shade'].map(licenceFor)).toEqual(Array(5).fill('BUSL-1.1'))
    expect(['shade/plugin-sdk', 'packages/client', 'packages/tree'].map(licenceFor)).toEqual(Array(3).fill('FSL-1.1-ALv2'))
  })

  it('finds every package\'s field and LICENSE.md as the split says, and refuses a wrong field or file', () => {
    setUp()
    expect(licenceProblems(licensed)).toEqual([])
    put('packages/client/package.json', json({ name: '@x/client', license: 'BUSL-1.1' }))
    put('shade/package.json', json({ name: '@x/shade', license: 'FSL-1.1-ALv2' }))
    expect(licenceProblems(licensed)).toEqual([
      '@x/client (packages/client): its package.json says license "BUSL-1.1", not FSL-1.1-ALv2',
      '@x/shade (shade): its package.json says license "FSL-1.1-ALv2", not BUSL-1.1'
    ])
    setUp()
    rmSync(join(licensed, 'shade/plugin-sdk/LICENSE.md'))
    put('shade/LICENSE.md', fsl)
    put('packages/client/LICENSE.md', `${fsl}A change.\n`)
    expect(licenceProblems(licensed)).toEqual([
      '@x/shade (shade): shade/LICENSE.md is FSL-1.1-ALv2, not BUSL-1.1',
      '@x/sdk (shade/plugin-sdk): LICENSE.md is BUSL-1.1, not FSL-1.1-ALv2 (it needs its own LICENSE.md)',
      'shade/LICENSE.md differs from packages/client/LICENSE.md: the FSL text is the same, unchanged, everywhere'
    ])
  })

  it('holds for SHADE\'s own packages, and their dry-run tarballs carry the right licence', () => {
    expect(licenceProblems(shadeRepo)).toEqual([])
    const folders = new Map(workspacePackages(shadeRepo).map(each => [each.manifest.name, each.folder]))
    const results = releasePackages({ dryRun: true, repo: shadeRepo, log: () => {} })
    expect(results.length).toBeGreaterThan(1)
    for (const result of results) {
      const expected = licenceFor(folders.get(result.name)!)
      expect({ name: result.name, ...result.licence }).toEqual({ name: result.name, field: expected, file: expected })
    }
    expect(results.find(result => result.name === '@shadestack/core')?.licence).toEqual({ field: 'BUSL-1.1', file: 'BUSL-1.1' })
    expect(results.find(result => result.name === '@shadestack/plugin-sdk')?.licence).toEqual({ field: 'FSL-1.1-ALv2', file: 'FSL-1.1-ALv2' })
  }, 180_000)
})
