import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildEnv, buildForE2e, buildInputs, buildState, inputHash, recordBuild, restoreBuild, saveBuild } from '../../scripts/e2e-build.mjs'

/** A checkout with the files given (path → content), committed, and `.gitignore`'s outputs. */
function checkout(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'shade-e2e-build-'))
  write(root, { '.gitignore': 'node_modules\n.output\ndist\n', ...files })
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'x']]) {
    expect(spawnSync('git', args, { cwd: root }).status).toBe(0)
  }
  return root
}
function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}
const SOURCES = {
  'package.json': '{}',
  'pnpm-lock.yaml': 'lock: 1',
  'apps/admin/app/app.vue': '<template />',
  'apps/admin/LICENSE': 'MIT',
  'apps/api/src/server.ts': 'export {}',
  'shade/modules/media/media/server/media.ts': 'export {}',
  'packages/svg/src/index.ts': 'export {}',
  // What no build reads.
  'docs/decisions/0001.md': '# 1',
  'e2e/tests/media.spec.ts': 'test()',
  'shade/test/modules/media/media/media.test.ts': 'test()',
  'apps/api/test/x.test.ts': 'test()',
  'shade/modules/media/media/README.md': '# Media',
  'scripts/e2e-affected.mjs': '',
  '.github/workflows/ci.yml': '',
  'deploy/compose.yml': ''
}
/** A build's output, as the build leaves it. */
const built = (root: string, name: 'admin' | 'api', content = 'built') =>
  write(root, name === 'admin' ? { 'apps/admin/.output/public/index.html': content } : { 'apps/api/dist/server.mjs': content })

describe('building the admin and the API only when what they are built from changed (scripts/e2e-build.mjs)', () => {
  it('reads the sources, committed or not, and leaves out what no build reads, ignored files and the other app', () => {
    const root = checkout(SOURCES)
    write(root, { 'shade/modules/media/media/server/new.ts': 'export {}', 'apps/admin/node_modules/x/index.js': '' })
    const common = ['.gitignore', 'package.json', 'packages/svg/src/index.ts', 'pnpm-lock.yaml', 'shade/modules/media/media/server/media.ts', 'shade/modules/media/media/server/new.ts']
    expect(buildInputs(root, 'admin')).toEqual(['apps/admin/LICENSE', 'apps/admin/app/app.vue', ...common].sort())
    expect(buildInputs(root, 'api')).toEqual(['apps/admin/LICENSE', 'apps/admin/app/app.vue', 'apps/api/src/server.ts', ...common].sort())
  })

  it('hashes what the files hold: a change to a source changes it, one to a spec, test or doc does not', () => {
    const root = checkout(SOURCES)
    const before = inputHash(root, 'admin')
    write(root, { 'e2e/tests/media.spec.ts': 'test(2)', 'docs/decisions/0001.md': '# 2', 'shade/test/modules/media/media/media.test.ts': 'test(2)' })
    expect(inputHash(root, 'admin')).toBe(before)
    write(root, { 'apps/api/src/server.ts': 'export const x = 1' })
    expect(inputHash(root, 'admin')).toBe(before)
    write(root, { 'shade/modules/media/media/server/media.ts': 'export const x = 1' })
    expect(inputHash(root, 'admin')).not.toBe(before)
    // A deleted source counts too.
    const changed = inputHash(root, 'admin')
    rmSync(join(root, 'packages/svg/src/index.ts'))
    expect(inputHash(root, 'admin')).not.toBe(changed)
  })

  it('skips a build only when its output is the one recorded and nothing it is built from changed since', () => {
    const root = checkout(SOURCES)
    expect(buildState(root, 'api')).toEqual({ build: true, reason: 'not built yet' })
    built(root, 'api')
    expect(buildState(root, 'api')).toEqual({ build: true, reason: 'built, but not by this script: what it was built from is unknown' })
    recordBuild(root, 'api')
    expect(buildState(root, 'api')).toEqual({ build: false, reason: 'nothing it is built from changed since the last build' })
    // A change of a source.
    write(root, { 'apps/api/src/server.ts': 'export const x = 1' })
    expect(buildState(root, 'api')).toEqual({ build: true, reason: 'what it is built from changed since the last build' })
    recordBuild(root, 'api')
    // Built again by hand after the record (pnpm --filter @shadestack/api build): from what is unknown.
    built(root, 'api', 'built by hand')
    expect(buildState(root, 'api')).toMatchObject({ build: true, reason: 'its output changed since the last build' })
    // A record that can't be read.
    write(root, { 'apps/api/dist/e2e-build.json': '{' })
    expect(buildState(root, 'api')).toMatchObject({ build: true })
  })

  it('hashes the environment a build reads, the admin\'s .env and the installed packages, and nothing else of the environment', () => {
    const root = checkout(SOURCES)
    expect(buildEnv({ NUXT_PUBLIC_X: '1', NODE_ENV: 'production', VITE_Y: '2', NITRO_PRESET: 'static', SHADE_DEV_MODULES: 'a', PATH: '/bin', SHADE_TEST_SLOT: '6' }))
      .toEqual(['NITRO_PRESET=static', 'NODE_ENV=production', 'NUXT_PUBLIC_X=1', 'SHADE_DEV_MODULES=a', 'VITE_Y=2'])
    const before = inputHash(root, 'admin', {})
    expect(inputHash(root, 'admin', { PATH: '/bin', SHADE_TEST_SLOT: '6' })).toBe(before)
    expect(inputHash(root, 'admin', { NUXT_PUBLIC_X: '1' })).not.toBe(before)
    expect(inputHash(root, 'admin', { NODE_ENV: 'development' })).not.toBe(before)
    // Ignored by git, read anyway.
    write(root, { 'apps/admin/.env': 'NUXT_PUBLIC_X=1', '.gitignore': 'node_modules\n.output\ndist\n.env\n' })
    const withEnv = inputHash(root, 'admin', {})
    expect(withEnv).not.toBe(before)
    write(root, { 'node_modules/.pnpm/lock.yaml': 'lockfileVersion: 9' })
    expect(inputHash(root, 'admin', {})).not.toBe(withEnv)
  })

  it('copies a build another checkout made from the same inputs, and builds when an input differs', () => {
    const cache = mkdtempSync(join(tmpdir(), 'shade-e2e-cache-'))
    const runs: string[] = []
    const run = (root: string) => (name: 'admin' | 'api') => {
      runs.push(`${root}:${name}`)
      built(root, name, `built in ${root}`)
      return { status: 0 }
    }
    // A first worktree builds both and keeps them.
    const first = checkout(SOURCES)
    buildForE2e(first, { cache, run: run(first) })
    expect(runs).toEqual([`${first}:admin`, `${first}:api`])
    // A fresh one with the same sources copies them: nothing built, its own record written.
    const second = checkout(SOURCES)
    buildForE2e(second, { cache, run: run(second) })
    expect(runs).toHaveLength(2)
    expect(readFileSync(join(second, 'apps/api/dist/server.mjs'), 'utf8')).toBe(`built in ${first}`)
    expect(buildState(second, 'api')).toMatchObject({ build: false })
    expect(buildState(second, 'admin')).toMatchObject({ build: false })
    // One that changed a source of the API only: the admin copied, the API built.
    const third = checkout({ ...SOURCES, 'apps/api/src/server.ts': 'export const changed = 1' })
    buildForE2e(third, { cache, run: run(third) })
    expect(runs).toEqual([`${first}:admin`, `${first}:api`, `${third}:api`])
    // An environment variable the build reads: both built.
    const fourth = checkout(SOURCES)
    process.env.NUXT_PUBLIC_E2E_BUILD_TEST = '1'
    try {
      buildForE2e(fourth, { cache, run: run(fourth) })
    } finally {
      delete process.env.NUXT_PUBLIC_E2E_BUILD_TEST
    }
    expect(runs.slice(3)).toEqual([`${fourth}:admin`, `${fourth}:api`])
  })

  it('builds again over a kept build whose files changed, and keeps only the three builds of each app used last', () => {
    const cache = mkdtempSync(join(tmpdir(), 'shade-e2e-cache-'))
    const first = checkout(SOURCES)
    built(first, 'api')
    const inputs = inputHash(first, 'api')
    recordBuild(first, 'api', inputs)
    saveBuild(first, 'api', inputs, cache)
    // Someone changed the kept copy: not used, and gone.
    write(cache, { [`api-${inputs}/files/server.mjs`]: 'changed' })
    const second = checkout(SOURCES)
    expect(restoreBuild(second, 'api', inputHash(second, 'api'), cache)).toBe(false)
    expect(existsSync(join(cache, `api-${inputs}`))).toBe(false)
    expect(buildState(second, 'api')).toMatchObject({ build: true })
    // Five builds kept one after the other: the three used last stay.
    const hashes = ['1', '2', '3', '4', '5'].map(digit => digit.repeat(64))
    hashes.forEach((hash, index) => {
      saveBuild(first, 'api', hash, cache)
      const at = new Date(Date.now() - (10 - index) * 60_000)
      utimesSync(join(cache, `api-${hash}`), at, at)
    })
    saveBuild(first, 'api', hashes[4]!, cache)
    expect(readdirSync(cache).sort()).toEqual(hashes.slice(2).map(hash => `api-${hash}`))
  })

  it('builds when it cannot tell: outside a git checkout', () => {
    const root = mkdtempSync(join(tmpdir(), 'shade-e2e-build-'))
    write(root, SOURCES)
    built(root, 'admin')
    expect(buildState(root, 'admin')).toMatchObject({ build: true, reason: expect.stringContaining('git') })
  })
})
