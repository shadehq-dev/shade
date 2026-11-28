import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { readEnvFiles } from '../src/env-file.ts'
import { INSTANCE_SECRETS, readOrCreateSecretFile, resolveSecrets, withPassword } from '../src/instance-secrets.ts'

/*
 * The instance's secrets, generated on the first start into SHADE_SECRETS_DIR (decision 0004 point 17). No test prints
 * a generated value: they are compared, or hashed when they cross a process.
 */
const scratch = mkdtempSync(join(tmpdir(), 'shade-secrets-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let folders = 0
const folder = () => mkdtempSync(join(scratch, `${++folders}-`))

/** What a container of the deployment template starts with: addresses without passwords, nothing secret. */
const start = (dir: string, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  SHADE_SECRETS_DIR: dir,
  SHADE_API_URL: 'https://admin.example.test',
  DATABASE_URL: 'postgres://shade@postgres:5432/shade',
  REDIS_URL: 'redis://redis:6379',
  ...more
})

const API_SECRETS = INSTANCE_SECRETS.filter(secret => !secret.databaseOnly).map(secret => secret.name)

describe('the instance\'s secrets', () => {
  it('are generated on the first start and the same ones read on every start after', () => {
    const dir = folder()
    const first = start(dir)
    expect(readEnvFiles(first)).toBeNull()
    for (const name of API_SECRETS) expect(first[name], name).toMatch(/^\S{32,}$/)
    expect(readdirSync(dir).sort()).toEqual([...API_SECRETS].sort())
    // The addresses take the generated passwords, and the API starts with what was generated.
    expect(first.DATABASE_URL).toBe(`postgres://shade:${first.SHADE_DB_PASSWORD}@postgres:5432/shade`)
    expect(first.REDIS_URL).toBe(`redis://:${first.REDIS_PASSWORD}@redis:6379`)
    const config = loadConfig(first)
    expect(config.APP_SECRET).toBe(first.APP_SECRET)
    expect(Buffer.from(first.SHADE_BACKUP_KEY!, 'base64')).toHaveLength(32)

    const restart = start(dir)
    expect(readEnvFiles(restart)).toBeNull()
    for (const name of API_SECRETS) expect(restart[name] === first[name], name).toBe(true)
    expect(restart.DATABASE_URL === first.DATABASE_URL).toBe(true)
  })

  it('take what is set instead, an empty value counting as unset, and write nothing for it', () => {
    const dir = folder()
    const set = 's'.repeat(48)
    const env = start(dir, { APP_SECRET: set, SHADE_DB_PASSWORD: 'setdbpassword', REDIS_PASSWORD: '', REDIS_URL: 'redis://:fromurl@redis:6379' })
    expect(readEnvFiles(env)).toBeNull()
    expect(env.APP_SECRET).toBe(set)
    expect(env.DATABASE_URL).toBe('postgres://shade:setdbpassword@postgres:5432/shade')
    // A blanked variable is generated; an address with its own password keeps it.
    expect(env.REDIS_PASSWORD).toMatch(/^[0-9a-f]{64}$/)
    expect(env.REDIS_URL).toBe('redis://:fromurl@redis:6379')
    expect(existsSync(join(dir, 'APP_SECRET'))).toBe(false)
    expect(existsSync(join(dir, 'SHADE_DB_PASSWORD'))).toBe(false)

    // Set after a first start that generated it: the set one wins, the file stays.
    const later = start(dir, { REDIS_PASSWORD: 'setlater' })
    expect(readEnvFiles(later)).toBeNull()
    expect(later.REDIS_URL).toBe('redis://:setlater@redis:6379')
  })

  it('fill a blanked variable from the env file too', () => {
    const file = join(folder(), 'shade.env')
    writeFileSync(file, `APP_SECRET=${'f'.repeat(48)}\n`, { mode: 0o600 })
    const env = start(folder(), { SHADE_ENV_FILE: file, APP_SECRET: '' })
    expect(readEnvFiles(env)).toBeNull()
    expect(env.APP_SECRET).toBe('f'.repeat(48))
  })

  it('are only read when not generating, as the doctor reads them', () => {
    const dir = folder()
    const env = start(dir)
    expect(readEnvFiles(env, { generate: false })).toBeNull()
    expect(env.APP_SECRET).toBeUndefined()
    expect(readdirSync(dir)).toEqual([])
  })

  it('refuse an empty file rather than starting with an empty secret', () => {
    const dir = folder()
    writeFileSync(join(dir, 'APP_SECRET'), '\n')
    expect(readEnvFiles(start(dir))).toMatch(/APP_SECRET in SHADE_SECRETS_DIR is empty/)
  })

  it('stop the start when the folder cannot be written, naming the secret, never a value', () => {
    expect(readEnvFiles(start(join(scratch, 'not-there')))).toMatch(/^APP_SECRET cannot be generated in SHADE_SECRETS_DIR: ENOENT$/)
  })

  it('are the same for containers that start at once', async () => {
    const dir = folder()
    const module = new URL('../src/instance-secrets.ts', import.meta.url).href
    // Each waits for the same moment, then reads or generates every secret, and prints a hash of what it got.
    const script = `
      import { createHash } from 'node:crypto'
      import { INSTANCE_SECRETS, readOrCreateSecretFile } from ${JSON.stringify(module)}
      while (Date.now() < ${Date.now() + 1500});
      const values = INSTANCE_SECRETS.map(secret => readOrCreateSecretFile(${JSON.stringify(dir)}, secret))
      process.stdout.write(createHash('sha256').update(values.join('\\n')).digest('hex'))
    `
    const run = () => new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk
      })
      child.stderr.on('data', (chunk: Buffer) => {
        err += chunk
      })
      child.on('error', reject)
      child.on('close', code => code === 0 ? resolve(out) : reject(new Error(`exit ${code}: ${err}`)))
    })
    const hashes = await Promise.all(Array.from({ length: 6 }, run))
    expect(new Set(hashes).size).toBe(1)
    const here = INSTANCE_SECRETS.map(secret => readOrCreateSecretFile(dir, secret))
    expect(hashes[0]).toBe(createHash('sha256').update(here.join('\n')).digest('hex'))
    // Nothing left aside: only the secrets themselves.
    expect(readdirSync(dir).sort()).toEqual(INSTANCE_SECRETS.map(secret => secret.name).sort())
  }, 20_000)

  it.skipIf(process.platform === 'win32')('are readable by their owner only, and Redis\'s password by the group Redis shares', () => {
    const dir = folder()
    for (const secret of INSTANCE_SECRETS) readOrCreateSecretFile(dir, secret)
    for (const secret of INSTANCE_SECRETS) {
      expect(statSync(join(dir, secret.name)).mode & 0o777, secret.name).toBe(secret.name === 'REDIS_PASSWORD' ? 0o440 : 0o400)
    }
  })

  it('keep the database\'s own superuser password out of the API\'s environment', () => {
    const env = start(folder())
    const sources = resolveSecrets(env, () => 'x'.repeat(32))
    expect(sources.map(source => source.name)).not.toContain('POSTGRES_PASSWORD')
    expect(env.POSTGRES_PASSWORD).toBeUndefined()
  })
})

describe('a connection address without a password', () => {
  it('takes the generated one; one with a password keeps its own', () => {
    expect(withPassword('postgres://shade@postgres:5432/shade', 'abc')).toBe('postgres://shade:abc@postgres:5432/shade')
    expect(withPassword('redis://redis:6379', 'abc')).toBe('redis://:abc@redis:6379')
    expect(withPassword('redis://:@redis:6379/0', 'abc')).toBe('redis://:abc@redis:6379/0')
    expect(withPassword('postgres://shade:own@postgres:5432/shade', 'abc')).toBe('postgres://shade:own@postgres:5432/shade')
    expect(withPassword('postgres://shade@postgres:5432/shade', 'a/b@c')).toBe('postgres://shade:a%2Fb%40c@postgres:5432/shade')
  })
})
