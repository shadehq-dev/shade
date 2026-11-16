import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { builtExports, builtPath, closureOf, exportedAs, exportTarget, importedModules, LICENCE, licenceProblems, NPM_REGISTRY, packedProblems, publishSelection, releaseContractProblems, releaseOptions, releasePackages, shadeVersion, stagePlan, stagePlans, stagedProblems, tarballLicence, tarballPaths, tarballProblems, workspacePackages } from '../../scripts/release-packages.mjs'

/*
 * The release of the SDK and the framework packages (decisions 0009, 0020; `pnpm release:packages`). Publishing needs
 * npm's token, so what is tested is how a package is staged and checked: on a small repository of its own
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
write('shade/kernel/version.ts', 'export const SHADE_VERSION = \'0.4.0\'\n')
write('shade/package.json', json({ name: '@x/shade', version: '0.4.0', license: 'Apache-2.0', private: true, type: 'module', exports: { './blocks': './blocks.ts' }, publishConfig: { access: 'public' }, dependencies: { 'zod': '^4.0.0', '@x/sdk': 'workspace:*' }, devDependencies: { vitest: '^5.0.0' } }))
write('shade/blocks.ts', 'import * as z from \'zod\'\nimport { helper } from \'./features/helper\'\n// import nothing from \'left-pad\'\nexport const blocks = [helper, z]\n')
write('shade/features/helper.ts', 'export const helper = \'import x from "not-a-module"\'\n')
write('shade/features/unused.ts', 'export const unused = 1\n')
write('shade/plugin-sdk/package.json', json({ name: '@x/sdk', version: '0.4.0', license: 'Apache-2.0', private: true, type: 'module', exports: { './server': './server.ts', './site': './site.ts', './database': './database.ts' }, bin: { 'x-plugin': './bin/x.mjs' }, publishConfig: { access: 'public' }, dependencies: { tsx: '^4.0.0' } }))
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
write('packages/client/package.json', json({ name: '@x/client', version: '0.4.0', license: 'Apache-2.0', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: { access: 'public' }, dependencies: { '@x/shade': 'workspace:*' }, devDependencies: { 'left-pad': '^1.0.0' } }))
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
      'const g = `${await import(\'g\')}`',
      // A type's import, as a declaration file writes it.
      'export declare const h: import(\'h\').H'
    ].join('\n')
    expect(importedModules(code).sort()).toEqual(['./a', '@x/b/sub', 'c', 'g', 'h'])
  })

  it('publishes built JavaScript with its declarations, never TypeScript source (decision 0020)', () => {
    expect(['src/index.ts', 'src/tree.tsx', 'bin/cli.mts'].map(builtPath)).toEqual(['src/index.js', 'src/tree.js', 'bin/cli.mjs'])
    expect(builtExports({
      '.': './src/index.ts',
      './island': './src/island.tsx',
      './render.css': './src/render.css',
      './site/*': './src/site/*',
      './svelte': { svelte: './src/index.ts', default: './src/index.ts' },
      './internal/*': './*.ts'
    })).toEqual({
      '.': { types: './src/index.d.ts', default: './src/index.js' },
      './island': { types: './src/island.d.ts', default: './src/island.js' },
      './render.css': './src/render.css',
      './site/*': './src/site/*',
      './svelte': { svelte: { types: './src/index.d.ts', default: './src/index.js' }, default: { types: './src/index.d.ts', default: './src/index.js' } },
      './internal/*': { types: './*.d.ts', default: './*.js' }
    })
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
      license: 'Apache-2.0',
      type: 'module',
      exports: { './server': './server.ts', './site': './site.ts', './database': './database.ts' },
      bin: { 'x-plugin': './bin/x.mjs' },
      dependencies: { '@x/shade': '0.4.0', 'tsx': '^4.0.0' },
      publishConfig: { access: 'public', registry: 'https://packages.example.org/' }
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
    const shadeRepo = fileURLToPath(new URL('../..', import.meta.url))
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

  it('refuses a package that is not public, a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package', () => {
    write('packages/client/package.json', json({ name: '@x/client', version: '0.3.9', license: 'Apache-2.0', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: {}, dependencies: { '@x/shade': 'workspace:*', '@x/unpublished': 'workspace:*' } }))
    write('packages/client/src/index.ts', 'export { blocks } from \'@x/shade/blocks\'\nexport * from \'@x/unpublished\'\n')
    const workspace = workspacePackages(repo)
    expect(stagePlan(workspace.find(each => each.manifest.name === '@x/client')!, workspace, '0.4.0', undefined, repo).problems).toEqual([
      '@x/client: its publishConfig says access undefined, not "public": frontends and plugins install it from npm',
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

  it('publishes only to an https registry, npm’s public one unless another is given', () => {
    expect(() => releasePackages({ dryRun: false, registry: 'http://packages.example.org/', repo })).toThrow('must be an https:// address')
    expect(() => releasePackages({ dryRun: true, registry: 'http://packages.example.org/', repo })).toThrow('must be an https:// address')
  })

  it('is a dry run unless told to publish', () => {
    expect(releaseOptions([])).toEqual({ dryRun: true, registry: NPM_REGISTRY, adapters: [] })
    expect(releaseOptions(['--dry-run'])).toEqual({ dryRun: true, registry: NPM_REGISTRY, adapters: [] })
    expect(releaseOptions(['--registry', 'https://other.example.org/'])).toEqual({ dryRun: true, registry: 'https://other.example.org/', adapters: [] })
    expect(releaseOptions(['--publish'])).toEqual({ dryRun: false, registry: NPM_REGISTRY, adapters: [] })
    expect(releaseOptions(['--publish', '--adapter', 'next', '--adapter', '@shadestack/nuxt'])).toEqual({ dryRun: false, registry: NPM_REGISTRY, adapters: ['next', '@shadestack/nuxt'] })
    expect(() => releaseOptions(['--publish', '--registry'])).toThrow('--registry needs an https:// address')
    expect(() => releaseOptions(['--publish', '--adapter'])).toThrow('--adapter needs an adapter\'s name')
    expect(() => releaseOptions(['--adapter', '--publish'])).toThrow('--adapter needs an adapter\'s name')
    expect(() => releaseOptions(['--publish', '--dry-run'])).toThrow('not both')
    expect(() => releaseOptions(['--pubish'])).toThrow('Unknown argument --pubish')
  })
})

describe('a framework adapter\'s own version line (decision 0009 point 7)', () => {
  const adapter = (fields: Record<string, unknown>) => json({ name: '@x/next', version: '2.3.0', versioning: 'own', license: 'Apache-2.0', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: { access: 'public' }, peerDependencies: { '@x/shade': '^0.4.0', 'fw': '^1.0.0' }, devDependencies: { '@x/shade': 'workspace:*' }, ...fields })
  const plan = () => {
    const workspace = workspacePackages(repo)
    return stagePlan(workspace.find(each => each.manifest.name === '@x/next')!, workspace, '0.4.0', undefined, repo)
  }
  write('packages/next/src/index.ts', 'export { blocks } from \'@x/shade/blocks\'\nexport const framework = () => import(\'fw\')\n')

  it('stages an adapter at its own version, with SHADE\'s packages as peers in the range it supports', () => {
    write('packages/next/package.json', adapter({}))
    write('packages/next/CHANGELOG.md', '# @x/next\n\n## 2.3.0\n\n- For fw 1.\n\n## 2.2.0\n')
    const staged = plan()
    expect(staged.problems).toEqual([])
    expect(staged.packageJson).toMatchObject({ version: '2.3.0', dependencies: {}, peerDependencies: { '@x/shade': '^0.4.0', 'fw': '^1.0.0' } })
    expect(staged.packageJson).not.toHaveProperty('versioning')
    expect(staged.files.map(file => file.to)).toEqual(['src/index.ts', 'CHANGELOG.md'])
  })

  it('refuses an adapter that depends on SHADE\'s packages, gives them different ranges, leaves out SHADE\'s version, or has no changelog section for its version', () => {
    write('packages/next/package.json', adapter({ version: '2.4.0', dependencies: { '@x/shade': 'workspace:*' }, peerDependencies: { fw: '^1.0.0' } }))
    expect(plan().problems).toEqual([
      '@x/next depends on @x/shade; an adapter takes SHADE\'s packages as peers, with the SHADE versions it supports',
      '@x/next: no peer on SHADE\'s packages says which SHADE versions it supports',
      '@x/next: its CHANGELOG.md has no section for 2.4.0 (## 2.4.0)'
    ])
    write('packages/next/package.json', adapter({ peerDependencies: { '@x/shade': '^0.3.0', '@x/sdk': '^0.4.0', 'fw': '^1.0.0' } }))
    expect(plan().problems).toEqual([
      '@x/next: its peers on SHADE\'s packages have different ranges (@x/shade ^0.3.0, @x/sdk ^0.4.0); give them one',
      '@x/next supports SHADE ^0.3.0, which leaves out SHADE 0.4.0: release it with a range that holds 0.4.0'
    ])
    write('packages/next/package.json', adapter({ version: 'next', peerDependencies: { '@x/shade': 'latest', 'fw': '^1.0.0' } }))
    rmSync(join(repo, 'packages/next/CHANGELOG.md'))
    expect(plan().problems).toEqual([
      '@x/next: its version "next" is no version',
      '@x/next: "latest" is no range of SHADE versions',
      '@x/next: it has no CHANGELOG.md'
    ])
  })

  it('publishes SHADE\'s packages together, and an adapter only alone', () => {
    const manifests = [{ name: '@x/shade' }, { name: '@x/sdk' }, { name: '@x/next', versioning: 'own' }, { name: '@x/nuxt', versioning: 'own' }]
    expect(publishSelection(manifests)).toEqual(['@x/shade', '@x/sdk'])
    expect(publishSelection(manifests, ['next', '@x/nuxt', 'next'])).toEqual(['@x/next', '@x/nuxt'])
    expect(() => publishSelection(manifests, ['shade'])).toThrow('shade is no framework adapter (@x/next, @x/nuxt)')
  })
})

describe('licences (decision 0020)', () => {
  const shadeRepo = fileURLToPath(new URL('../..', import.meta.url))
  // A workspace of its own: the root, core, the SDK inside it, a framework package, an app.
  const licensed = mkdtempSync(join(tmpdir(), 'shade-licence-test-'))
  afterAll(() => rmSync(licensed, { recursive: true, force: true }))
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(licensed, path)), { recursive: true })
    writeFileSync(join(licensed, path), text)
  }
  const apache = '                                 Apache License\n                           Version 2.0, January 2004\n                        http://www.apache.org/licenses/\n'
  const setUp = () => {
    rmSync(licensed, { recursive: true, force: true })
    put('pnpm-workspace.yaml', 'packages:\n  - apps/*\n  - packages/*\n  - shade\n  - shade/plugin-sdk\n\nonlyBuiltDependencies:\n  - esbuild\n')
    put('package.json', json({ name: 'x', license: 'Apache-2.0' }))
    put('LICENSE', apache.replace(/\n/g, '\r\n'))
    put('NOTICE', 'SHADE\nCopyright 2026 RG Digital (rg-digital.dev)\n')
    put('shade/package.json', json({ name: '@x/shade', license: 'Apache-2.0' }))
    put('apps/api/package.json', json({ name: '@x/api', license: 'Apache-2.0' }))
    put('shade/plugin-sdk/package.json', json({ name: '@x/sdk', license: 'Apache-2.0' }))
    put('packages/client/package.json', json({ name: '@x/client', license: 'Apache-2.0' }))
  }

  it('finds every package Apache-2.0 under the repository\'s LICENSE and NOTICE, and refuses another field or file', () => {
    setUp()
    expect(licenceProblems(licensed)).toEqual([])
    put('packages/client/package.json', json({ name: '@x/client', license: 'MIT' }))
    put('shade/package.json', json({ name: '@x/shade' }))
    put('shade/plugin-sdk/LICENSE.md', 'MIT License\n')
    expect(licenceProblems(licensed)).toEqual([
      '@x/client (packages/client): its package.json says license "MIT", not Apache-2.0',
      '@x/shade (shade): its package.json says license undefined, not Apache-2.0',
      '@x/sdk (shade/plugin-sdk): it has its own LICENSE.md; packages carry the repository\'s LICENSE and NOTICE'
    ])
    setUp()
    put('LICENSE', 'MIT License\n')
    rmSync(join(licensed, 'NOTICE'))
    expect(licenceProblems(licensed)).toEqual(['LICENSE is not the Apache License 2.0', 'There is no NOTICE at the root'])
    setUp()
    put('NOTICE', 'Another project\n')
    expect(licenceProblems(licensed)).toEqual(['NOTICE does not start with SHADE'])
  })

  it('holds for SHADE\'s own packages', () => {
    expect(licenceProblems(shadeRepo)).toEqual([])
  })

  // SHADE's own packages are packed, checked this way and loaded on plain Node by the release check
  // (`pnpm release:packages --dry-run`, and before every `--publish`), not here: packing them all takes over a minute.
  it('refuses a tarball without LICENSE and NOTICE, with another licence, or with TypeScript source', () => {
    const packed = (files: Record<string, string>) => new Map(Object.entries(files).map(([path, text]) => [`package/${path}`, text]))
    const good = { 'package.json': json({ name: '@x/client', license: LICENCE }), 'LICENSE': apache, 'NOTICE': 'SHADE\nCopyright\n', 'index.js': '', 'index.d.ts': '' }
    expect(tarballLicence(packed(good))).toEqual({ field: LICENCE, file: LICENCE, notice: true })
    expect(tarballProblems('@x/client', packed(good))).toEqual([])
    const { LICENSE: _licence, NOTICE: _notice, ...bare } = good
    expect(tarballProblems('@x/client', packed({ ...bare, 'package.json': json({ name: '@x/client', license: 'MIT' }) }))).toEqual([
      '@x/client: packed with license MIT, LICENSE missing or not the Apache License and no NOTICE of SHADE\'s, not Apache-2.0 with both (decision 0020)'
    ])
    expect(tarballProblems('@x/client', packed({ ...good, 'src/index.ts': '', 'cli.mts': '' }))).toEqual([
      '@x/client: packed with TypeScript source (src/index.ts, cli.mts), not built JavaScript (decision 0020)'
    ])
  })
})

describe('the contracts before a release (decisions 0004 point 15 and 0009 point 6)', () => {
  const contracts = mkdtempSync(join(tmpdir(), 'shade-release-contracts-'))
  afterAll(() => rmSync(contracts, { recursive: true, force: true }))
  const SDK = '@x/sdk/server'
  const sdk = (names: Record<string, { since: string, kind: string }>, date: string | null) => ({ entries: { [SDK]: names }, releases: { '0.1.0': { date, notes: [] } } })
  const api = (operations: Record<string, { auth: string }>) => ({ $comment: '', notes: {}, schemes: {}, operations })
  const site = { 'GET /api/v1/content/site': { auth: 'readToken' } }
  function at(sdkContract: unknown, apiContract: unknown) {
    const folder = mkdtempSync(join(contracts, 'repo-'))
    mkdirSync(join(folder, 'shade/plugin-sdk'), { recursive: true })
    writeFileSync(join(folder, 'shade/plugin-sdk/contract.json'), json(sdkContract))
    writeFileSync(join(folder, 'api-contract.json'), json(apiContract))
    return folder
  }
  /** The files of tag `v0.1.0`, as `git show` would give them; `shown` records what was asked. */
  const tagged = (files: Record<string, unknown>, shown: string[] = []) => (_repo: string, ref: string, path: string) => {
    shown.push(`${ref}:${path}`)
    return path in files ? json(files[path]) : null
  }
  const apiMatches = () => null

  it('before the first release: only the snapshot against the routes, no tag read', () => {
    const shown: string[] = []
    expect(releaseContractProblems(at(sdk({ a: { since: '0.1.0', kind: 'value' } }, null), api(site)), { show: tagged({}, shown), checkApi: apiMatches })).toEqual([])
    expect(shown).toEqual([])
    expect(releaseContractProblems(at(sdk({}, null), api(site)), { show: tagged({}), checkApi: () => 'GET /api/v1/content/site: added' }))
      .toEqual(['api-contract.json does not match the routes: GET /api/v1/content/site: added'])
  })

  it('after a release: the SDK contract and the API snapshot against the release tag\'s', () => {
    const released = { 'shade/plugin-sdk/contract.json': sdk({ a: { since: '0.1.0', kind: 'value' } }, '2026-12-01'), 'api-contract.json': api(site) }
    const shown: string[] = []
    // Unchanged, or only added to.
    expect(releaseContractProblems(at(sdk({ a: { since: '0.1.0', kind: 'value' }, b: { since: '0.2.0', kind: 'value' } }, '2026-12-01'), api({ ...site, 'GET /api/v1/content/media': { auth: 'readToken' } })), { show: tagged(released, shown), checkApi: apiMatches })).toEqual([])
    expect(shown).toEqual(['v0.1.0:shade/plugin-sdk/contract.json', 'v0.1.0:api-contract.json'])
    // A name dropped from the SDK's contract, and a route dropped from the snapshot.
    const problems = releaseContractProblems(at(sdk({}, '2026-12-01'), api({})), { show: tagged(released), checkApi: apiMatches })
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain(`${SDK}: a was in SHADE 0.1.0's contract and is gone from contract.json`)
    expect(problems[1]).toMatch(/breaking changes since SHADE 0\.1\.0:\n {2}- GET \/api\/v1\/content\/site: removed\n[\s\S]*\/api\/v2/)
  })

  it('refuses to release when the release tag is not there to compare with', () => {
    expect(releaseContractProblems(at(sdk({}, '2026-12-01'), api(site)), { show: tagged({}), checkApi: apiMatches })).toEqual([
      'SHADE 0.1.0 is released, but v0.1.0:shade/plugin-sdk/contract.json is not here to compare with: fetch the tags (git fetch --tags)',
      'SHADE 0.1.0 is released, but v0.1.0:api-contract.json is not here to compare with: fetch the tags (git fetch --tags)'
    ])
  })
})
