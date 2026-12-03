import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { runGenerateSecrets } from '../../src/console/generate-secrets.ts'
import { INSTANCE_SECRETS, readSecretFile } from '../../src/instance-secrets.ts'

/* `node console/generate-secrets.mjs`: run once by deploy/compose.yml before Postgres and Redis (decision 0004 point 17). */

const scratch = mkdtempSync(join(tmpdir(), 'shade-generate-secrets-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** The generator's folder as the template mounts it: one subfolder per volume. */
const instanceDir = () => {
  const dir = mkdtempSync(join(scratch, 'a-'))
  for (const name of ['app', 'owner', 'backup', 'backup-role', 'database']) mkdirSync(join(dir, name))
  return dir
}

const run = (env: NodeJS.ProcessEnv) => {
  const out: string[] = []
  const err: string[] = []
  return { code: runGenerateSecrets({ env, out: line => out.push(line), err: line => err.push(line) }), out, err }
}

describe('generate-secrets', () => {
  it('generates every secret not set, the database\'s own too, keeps them when run again, and prints names only', () => {
    const dir = instanceDir()
    const first = run({ SHADE_SECRETS_DIR: dir, APP_SECRET: 'a'.repeat(48) })
    expect(first.code).toBe(0)
    const generated = INSTANCE_SECRETS.filter(secret => secret.name !== 'APP_SECRET')
    const names = generated.map(secret => secret.name)
    expect(first.out).toEqual([`Generated: ${names.join(', ')}.`, 'Set in the environment, so not generated: APP_SECRET.'])
    for (const secret of generated) expect(existsSync(join(dir, secret.folder, secret.name)), secret.name).toBe(true)
    const values = generated.map(secret => readSecretFile(dir, secret))

    const again = run({ SHADE_SECRETS_DIR: dir, APP_SECRET: 'a'.repeat(48) })
    expect(again.out).toEqual([`Kept from an earlier start: ${names.join(', ')}.`, 'Set in the environment, so not generated: APP_SECRET.'])
    expect(again.err).toEqual([])
    expect(generated.map(secret => readSecretFile(dir, secret))).toEqual(values)
    for (const value of values) expect([...first.out, ...first.err, ...again.out].join('\n')).not.toContain(value)
  })

  it('warns when it generates a database\'s password, which a database already holding data would refuse', () => {
    const first = run({ SHADE_SECRETS_DIR: instanceDir(), SHADE_DB_PASSWORD: 'set' })
    expect(first.err).toHaveLength(1)
    expect(first.err[0]).toMatch(/^Warning: SHADE_DB_OWNER_PASSWORD, SHADE_DB_BACKUP_PASSWORD, REHEARSAL_POSTGRES_PASSWORD, POSTGRES_PASSWORD generated now\. If its database already holds data/)
  })

  it('removes what a stopped run left aside before it generates', () => {
    const dir = instanceDir()
    writeFileSync(join(dir, 'app', '.aside.APP_SECRET.1.abc'), 'half')
    const result = run({ SHADE_SECRETS_DIR: dir })
    expect(result.code).toBe(0)
    expect(result.out[0]).toBe('Removed what an earlier start left halfway: app/.aside.APP_SECRET.1.abc.')
    expect(existsSync(join(dir, 'app', '.aside.APP_SECRET.1.abc'))).toBe(false)
  })

  it('refuses to run without SHADE_SECRETS_DIR', () => {
    expect(run({}).code).toBe(1)
  })
})
