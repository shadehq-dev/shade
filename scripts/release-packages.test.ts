import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { closureOf, importedModules, releaseOptions, releasePackages, stagePlan, stagedProblems, tarballPaths, workspacePackages } from './release-packages.mjs'

/*
 * The release of the SDK and the framework packages (decisions 0046, 0057; `pnpm release:packages`). Publishing needs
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
write('shade/package.json', json({ name: '@x/shade', version: '0.4.0', private: true, type: 'module', exports: { './blocks': './blocks.ts' }, publishConfig: { access: 'restricted' }, dependencies: { 'zod': '^4.0.0', '@x/sdk': 'workspace:*' }, devDependencies: { vitest: '^5.0.0' } }))
write('shade/blocks.ts', 'import * as z from \'zod\'\nimport { helper } from \'./features/helper\'\n// import nothing from \'left-pad\'\nexport const blocks = [helper, z]\n')
write('shade/features/helper.ts', 'export const helper = \'import x from "not-a-module"\'\n')
write('shade/features/unused.ts', 'export const unused = 1\n')
write('shade/plugin-sdk/package.json', json({ name: '@x/sdk', version: '0.4.0', private: true, type: 'module', exports: { './server': './server.ts' }, bin: { 'x-plugin': './bin/x.mjs' }, publishConfig: { access: 'restricted' }, dependencies: { tsx: '^4.0.0' } }))
write('shade/plugin-sdk/server.ts', 'export { helper } from \'../features/helper\'\nexport type { Thing } from \'./types\'\n')
write('shade/plugin-sdk/types.ts', 'export interface Thing { id: string }\n')
write('shade/plugin-sdk/bin/x.mjs', 'import { register } from \'tsx/esm/api\'\nregister()\nawait import(\'../cli.ts\')\n')
write('shade/plugin-sdk/cli.ts', 'import { readFileSync } from \'node:fs\'\nexport const theme = readFileSync(new URL(\'./theme.css\', import.meta.url), \'utf8\')\n')
write('shade/plugin-sdk/theme.css', ':root { color: red }\n')
write('shade/plugin-sdk/CHANGELOG.md', '# Changelog\n')
write('packages/client/package.json', json({ name: '@x/client', version: '0.4.0', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: { access: 'restricted' }, dependencies: { '@x/shade': 'workspace:*' }, devDependencies: { 'left-pad': '^1.0.0' } }))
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

  it('stages a package that reaches outside its folder as a mirror, with its exports, bin and dependencies to match', () => {
    const workspace = workspacePackages(repo)
    const sdk = stagePlan(workspace.find(each => each.manifest.name === '@x/sdk')!, workspace, '0.4.0', 'https://packages.example.org/', repo)
    expect(sdk.mirror).toBe(true)
    expect(sdk.problems).toEqual([])
    expect(sdk.files.map(file => file.to)).toEqual(expect.arrayContaining(['shade/features/helper.ts', 'shade/plugin-sdk/server.ts', 'shade/plugin-sdk/CHANGELOG.md']))
    expect(sdk.packageJson).toEqual({
      name: '@x/sdk',
      version: '0.4.0',
      license: 'FSL-1.1-ALv2',
      type: 'module',
      exports: { './server': './shade/plugin-sdk/server.ts' },
      bin: { 'x-plugin': './shade/plugin-sdk/bin/x.mjs' },
      dependencies: { tsx: '^4.0.0' },
      publishConfig: { access: 'restricted', registry: 'https://packages.example.org/' }
    })
  })

  it('stages a package within its folder as it is, a workspace dependency at its version, and refuses what it does not declare', () => {
    const workspace = workspacePackages(repo)
    const shade = stagePlan(workspace.find(each => each.manifest.name === '@x/shade')!, workspace, '0.4.0', undefined, repo)
    expect(shade.mirror).toBe(false)
    expect(shade.files.map(file => file.to)).toEqual(['blocks.ts', 'features/helper.ts'])
    expect(shade.packageJson.dependencies).toEqual({ zod: '^4.0.0' })

    const client = stagePlan(workspace.find(each => each.manifest.name === '@x/client')!, workspace, '0.4.0', undefined, repo)
    expect(client.packageJson.dependencies).toEqual({ '@x/shade': '0.4.0' })
    expect(client.problems).toEqual(['packages/client/src/index.ts imports left-pad, which @x/client does not depend on (only a devDependency, or none)'])
  })

  it('refuses a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package', () => {
    write('packages/client/package.json', json({ name: '@x/client', version: '0.3.9', private: true, type: 'module', exports: { '.': './src/index.ts' }, publishConfig: {}, dependencies: { '@x/shade': 'workspace:*', '@x/unpublished': 'workspace:*' } }))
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
