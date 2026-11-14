import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/deploy-smoke.mjs', import.meta.url))

// The smoke test itself needs a built image and Docker (CI's release job runs it); here only what it does without one.
describe('the deploy smoke test (scripts/deploy-smoke.mjs)', () => {
  it('says how to run it and exits 2 (could not run) without an image, before touching Docker', () => {
    const env = { ...process.env, SHADE_IMAGE: '', PATH: '' }
    const run = spawnSync(process.execPath, [script], { env, encoding: 'utf8' })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('usage: node scripts/deploy-smoke.mjs --image <image> (or set SHADE_IMAGE)')
  })

  it('refuses an option it does not know', () => {
    const run = spawnSync(process.execPath, [script, '--imgae', 'shade:ci'], { env: { ...process.env, PATH: '' }, encoding: 'utf8' })
    expect(run.status).not.toBe(0)
    expect(run.stderr).toMatch(/Unknown option '--imgae'/)
  })
})
