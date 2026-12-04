import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { sharedModuleFile, sharedModuleUrls } from '../../src/installed/package-imports.ts'

const api = fileURLToPath(new URL('../..', import.meta.url))
// Outside the repository on purpose: without the hooks nothing there can find the SDK, zod or drizzle.
const packages = mkdtempSync(join(tmpdir(), 'shade-package-imports-'))
// This run's own folder in apps/api/.data, so two runs of the suite in one checkout never share one.
mkdirSync(join(api, '.data'), { recursive: true })
const inRepository = (name: string) => mkdtempSync(join(api, '.data', `package-imports-${name}-`))
let outdir: string | undefined
afterAll(() => {
  rmSync(packages, { recursive: true, force: true })
  if (outdir) rmSync(outdir, { recursive: true, force: true })
})

mkdirSync(join(packages, 'notes'))
writeFileSync(join(packages, 'notes', 'module.mjs'), [
  'import { assertCan } from \'@shadestack/module-sdk/server\'',
  'import { defineCollection } from \'@shadestack/module-sdk/shared\'',
  'import { sql } from \'drizzle-orm\'',
  'import { pgTable } from \'drizzle-orm/pg-core\'',
  'import * as z from \'zod\'',
  'export default { assertCan, defineCollection, sql, pgTable, object: z.object }'
].join('\n'))

/** Runs a check script in its own Node process: the source (Node strips the types), or a built one as it is. */
function run(args: string[]) {
  const out = execFileSync(process.execPath, args, { cwd: api, encoding: 'utf8' })
  return JSON.parse(out.trim().split('\n').pop()!) as Record<string, unknown>
}
const check = (...flags: string[]) => run(['test/testing/fixtures/check-package-imports.ts', packages, ...flags])

describe('installed plugin packages run on the API\'s own modules (decision 0011)', () => {
  it('maps every shared module to a file in shared-modules/, in the source and the built API', () => {
    expect(sharedModuleFile('@shadestack/module-sdk/server')).toBe('module-sdk-server')
    expect(sharedModuleFile('drizzle-orm/pg-core')).toBe('drizzle-orm-pg-core')
    expect(Object.values(sharedModuleUrls('file:///app/dist/server.mjs'))).toContain('file:///app/dist/shared-modules/zod.mjs')
    expect(Object.values(sharedModuleUrls('file:///app/dist/chunks/chunk-ABC.mjs'))).toContain('file:///app/dist/shared-modules/zod.mjs')
    // A console command is a bundle in dist/console/, as /app/console/status.mjs in the image.
    expect(Object.values(sharedModuleUrls('file:///app/console/status.mjs'))).toContain('file:///app/shared-modules/zod.mjs')
    expect(Object.values(sharedModuleUrls('file:///repo/apps/api/src/installed/package-imports.ts'))).toContain('file:///repo/apps/api/src/installed/shared-modules/module-sdk-server.ts')
  })

  it('gives a package the API\'s own SDK, zod and drizzle, never copies', () => {
    expect(check()).toEqual({ sdkServer: true, sdkShared: true, zod: true, drizzle: true, pgCore: true })
  }, 60_000)

  it('does the same in the built API, where the shared modules are files of their own', async () => {
    // Inside apps/api, where sharp and workerd (native, installed next to the build in the image) resolve.
    outdir = inRepository('dist')
    // @ts-expect-error: a JavaScript build script without types
    const { buildApi } = await import('../../scripts/build.mjs') as { buildApi: (options: object) => Promise<void> }
    await buildApi({ outdir, extraEntries: { check: join(api, 'test/testing/fixtures/check-package-imports.ts') } })
    // The console commands that load the modules are part of that build: one copy of the kernel and the shared modules.
    for (const command of ['status', 'create-token', 'export', 'import', 'queue', 'schema', 'rotate-secrets']) {
      expect(readFileSync(join(outdir, 'console', `${command}.mjs`), 'utf8'), command).toMatch(/from "\.\.\/chunks\//)
    }
    expect(run([join(outdir, 'check.mjs'), packages])).toEqual({ sdkServer: true, sdkShared: true, zod: true, drizzle: true, pgCore: true })
  }, 120_000)

  it('could not resolve them at all without the hooks', () => {
    expect(check('--no-hooks')).toEqual({ error: expect.stringMatching(/Cannot find (package|module)/) })
  }, 60_000)

  it('never loads the SDK\'s testing entries for a package, however it names them (decision 0009)', () => {
    // Inside the repository, where the testing entry resolves without the hooks, as on an instance run from source.
    const inside = inRepository('test-entries')
    mkdirSync(join(inside, 'helper'), { recursive: true })
    try {
      writeFileSync(join(inside, 'helper', 'module.mjs'), [
        'const name = [\'@shadestack/module-sdk\', \'testing\'].join(\'/\')',
        'const testing = await import(name)',
        'export default { loaded: typeof testing.accountRouteContext }'
      ].join('\n'))
      const helper = (...flags: string[]) => run(['test/testing/fixtures/check-test-entries.ts', inside, ...flags])
      expect(helper()).toEqual({ error: 'A server package may not import @shadestack/module-sdk/testing: the SDK\'s testing entries are for tests only' })
      // Without the hooks it would load.
      expect(helper('--no-hooks')).toEqual({ loaded: 'function' })
      // Nor by its path, built from a module's address.
      writeFileSync(join(inside, 'helper', 'module.mjs'), [
        'const file = new URL(\'../../../../../shade/module-sdk/testing.ts\', import.meta.url).href',
        'const testing = await import(file)',
        'export default { loaded: typeof testing.accountRouteContext }'
      ].join('\n'))
      expect(helper()).toEqual({ error: expect.stringContaining('may not import') })
      expect(helper('--no-hooks')).toEqual({ loaded: 'function' })
      // Nor through `require`: the hook runs in the thread, for `require` as for `import`.
      writeFileSync(join(inside, 'helper', 'module.mjs'), [
        'import { createRequire } from \'node:module\'',
        'const require = createRequire(import.meta.url)',
        'let loaded',
        'try { loaded = typeof require(\'@shadestack/module-sdk/testing\').accountRouteContext } catch (error) { loaded = error.message }',
        'export default { loaded }'
      ].join('\n'))
      expect(helper()).toEqual({ loaded: 'A server package may not import @shadestack/module-sdk/testing: the SDK\'s testing entries are for tests only' })
      expect(helper('--no-hooks')).toEqual({ loaded: 'function' })
    } finally {
      rmSync(inside, { recursive: true, force: true })
    }
  }, 60_000)
})
