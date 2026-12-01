import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/deploy-update-check.mjs', import.meta.url))

// The check itself needs a built image and Docker; here only what it does without one.
describe('the update check (scripts/deploy-update-check.mjs)', () => {
  it('says how to run it and exits 2 (could not run) without an image, before touching Docker', () => {
    const run = spawnSync(process.execPath, [script], { env: { ...process.env, SHADE_IMAGE: '', PATH: '' }, encoding: 'utf8' })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('usage: node scripts/deploy-update-check.mjs --image <image> (or set SHADE_IMAGE)')
  })

  it('refuses --no-upload together with --require-upload', () => {
    const run = spawnSync(process.execPath, [script, '--image', 'x', '--no-upload', '--require-upload'], { env: { ...process.env, PATH: '' }, encoding: 'utf8' })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('--no-upload and --require-upload cannot be used together')
  })

  it('refuses an option it does not know and a rate below eight', () => {
    const unknown = spawnSync(process.execPath, [script, '--imgae', 'x'], { env: { ...process.env, PATH: '' }, encoding: 'utf8' })
    expect(unknown.status).not.toBe(0)
    expect(unknown.stderr).toMatch(/Unknown option '--imgae'/)
    const slow = spawnSync(process.execPath, [script, '--image', 'x', '--rate', '5'], { env: { ...process.env, PATH: '' }, encoding: 'utf8' })
    expect(slow.status).toBe(2)
    expect(slow.stderr).toContain('--rate must be at least 8')
  })
})
