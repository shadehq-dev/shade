import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { runGenerateSecrets } from '../../src/console/generate-secrets.ts'
import { INSTANCE_SECRETS, readSecretFile } from '../../src/instance-secrets.ts'

/* `node console/generate-secrets.mjs`: run once by deploy/compose.yml before Postgres and Redis (decision 0004 point 17). */

const scratch = mkdtempSync(join(tmpdir(), 'shade-generate-secrets-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const run = (env: NodeJS.ProcessEnv) => {
  const out: string[] = []
  const err: string[] = []
  return { code: runGenerateSecrets({ env, out: line => out.push(line), err: line => err.push(line) }), out, err }
}

describe('generate-secrets', () => {
  it('generates every secret not set, the database\'s own too, keeps them when run again, and prints names only', () => {
    const dir = mkdtempSync(join(scratch, 'a-'))
    const first = run({ SHADE_SECRETS_DIR: dir, APP_SECRET: 'a'.repeat(48) })
    expect(first.code).toBe(0)
    const generated = INSTANCE_SECRETS.map(secret => secret.name).filter(name => name !== 'APP_SECRET')
    expect(first.out).toEqual([`Generated: ${generated.join(', ')}.`, 'Set in the environment, so not generated: APP_SECRET.'])
    expect(readdirSync(dir).sort()).toEqual([...generated].sort())
    const values = generated.map(name => readSecretFile(dir, name))

    const again = run({ SHADE_SECRETS_DIR: dir, APP_SECRET: 'a'.repeat(48) })
    expect(again.out).toEqual([`Kept from an earlier start: ${generated.join(', ')}.`, 'Set in the environment, so not generated: APP_SECRET.'])
    expect(generated.map(name => readSecretFile(dir, name))).toEqual(values)
    for (const value of values) expect([...first.out, ...again.out].join('\n')).not.toContain(value)
  })

  it('refuses to run without SHADE_SECRETS_DIR', () => {
    expect(run({}).code).toBe(1)
  })
})
