import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildInputs, buildState, inputHash, recordBuild } from '../../scripts/e2e-build.mjs'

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
  'shade/features/media/server/media.ts': 'export {}',
  'packages/render/src/index.ts': 'export {}',
  // What no build reads.
  'docs/decisions/0001.md': '# 1',
  'e2e/tests/media.spec.ts': 'test()',
  'shade/test/features/media/media.test.ts': 'test()',
  'apps/api/test/x.test.ts': 'test()',
  'shade/features/media/README.md': '# Media',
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
    write(root, { 'shade/features/media/server/new.ts': 'export {}', 'apps/admin/node_modules/x/index.js': '' })
    const common = ['.gitignore', 'package.json', 'packages/render/src/index.ts', 'pnpm-lock.yaml', 'shade/features/media/server/media.ts', 'shade/features/media/server/new.ts']
    expect(buildInputs(root, 'admin')).toEqual(['apps/admin/LICENSE', 'apps/admin/app/app.vue', ...common].sort())
    expect(buildInputs(root, 'api')).toEqual(['apps/admin/LICENSE', 'apps/admin/app/app.vue', 'apps/api/src/server.ts', ...common].sort())
  })

  it('hashes what the files hold: a change to a source changes it, one to a spec, test or doc does not', () => {
    const root = checkout(SOURCES)
    const before = inputHash(root, 'admin')
    write(root, { 'e2e/tests/media.spec.ts': 'test(2)', 'docs/decisions/0001.md': '# 2', 'shade/test/features/media/media.test.ts': 'test(2)' })
    expect(inputHash(root, 'admin')).toBe(before)
    write(root, { 'apps/api/src/server.ts': 'export const x = 1' })
    expect(inputHash(root, 'admin')).toBe(before)
    write(root, { 'shade/features/media/server/media.ts': 'export const x = 1' })
    expect(inputHash(root, 'admin')).not.toBe(before)
    // A deleted source counts too.
    const changed = inputHash(root, 'admin')
    rmSync(join(root, 'packages/render/src/index.ts'))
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

  it('builds when it cannot tell: outside a git checkout', () => {
    const root = mkdtempSync(join(tmpdir(), 'shade-e2e-build-'))
    write(root, SOURCES)
    built(root, 'admin')
    expect(buildState(root, 'admin')).toMatchObject({ build: true, reason: expect.stringContaining('git') })
  })
})
