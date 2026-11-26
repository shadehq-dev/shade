import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/s3-check.ts', import.meta.url))
const STORAGE = ['STORAGE_S3_BUCKET', 'STORAGE_S3_REGION', 'STORAGE_S3_ENDPOINT', 'STORAGE_S3_ACCESS_KEY_ID', 'STORAGE_S3_SECRET_ACCESS_KEY', 'STORAGE_S3_FORCE_PATH_STYLE']

/** Runs `pnpm s3:check` with only these storage settings. */
function check(settings: Record<string, string>) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !STORAGE.includes(name)))
  return spawnSync(process.execPath, [script], { env: { ...env, ...settings }, encoding: 'utf8' })
}

// The check itself runs by hand against a real bucket (decision 0008 point 13); here only that it asks for one first.
describe('pnpm s3:check (scripts/s3-check.ts)', () => {
  it('names every missing setting and exits 1 before calling anything', () => {
    const run = check({})
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('Set STORAGE_S3_BUCKET, STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY (and STORAGE_S3_REGION, STORAGE_S3_ENDPOINT for a service other than AWS).')
    expect(run.stdout).toBe('')
  })

  it('names only the ones still missing, never the values given', () => {
    const run = check({ STORAGE_S3_BUCKET: 'bucket', STORAGE_S3_ACCESS_KEY_ID: 'key-id-value' })
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/^Set STORAGE_S3_SECRET_ACCESS_KEY \(and/)
    expect(run.stderr).not.toContain('key-id-value')
  })
})
