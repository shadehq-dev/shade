import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { readEnvFiles } from '../src/env-file.ts'
import { INSTANCE_SECRETS, keptSecretsFingerprint, readOrCreateSecretFile, removeLeftovers, resolveSecrets, withPassword, type InstanceSecret } from '../src/instance-secrets.ts'

/*
 * The instance's secrets, generated on the first start into SHADE_SECRETS_DIR (decision 0004 point 17). No test prints
 * a generated value: they are compared, or hashed when they cross a process.
 */
const scratch = mkdtempSync(join(tmpdir(), 'shade-secrets-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let folders = 0
const folder = () => mkdtempSync(join(scratch, `${++folders}-`))
/** A secrets folder as the template's generator mounts it: one subfolder per volume. */
const instanceDir = () => {
  const dir = folder()
  for (const name of ['app', 'owner', 'backup', 'backup-role', 'database']) mkdirSync(join(dir, name))
  return dir
}
const fileOf = (dir: string, secret: InstanceSecret) => join(dir, secret.folder, secret.name)
const secret = (name: string) => INSTANCE_SECRETS.find(each => each.name === name)!
/** Every file in the secrets folder, as `folder/name`. */
const files = (dir: string) => readdirSync(dir).flatMap(sub => readdirSync(join(dir, sub)).map(name => `${sub}/${name}`)).sort()

/** What a container of the deployment template starts with: addresses without passwords, nothing secret. */
const start = (dir: string, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  SHADE_SECRETS_DIR: dir,
  SHADE_API_URL: 'https://admin.example.test',
  DATABASE_URL: 'postgres://shade@postgres:5432/shade',
  REDIS_URL: 'redis://redis:6379',
  ...more
})

/** What the one `all` container loads: every secret but the database's superuser password. */
const ALL_ROLE = INSTANCE_SECRETS.filter(each => each.roles.includes('all'))

describe('the instance\'s secrets', () => {
  it('are generated on the first start and the same ones read on every start after', () => {
    const dir = instanceDir()
    const first = start(dir)
    expect(readEnvFiles(first)).toBeNull()
    for (const { name } of ALL_ROLE) expect(first[name], name).toMatch(/^\S{32,}$/)
    expect(files(dir)).toEqual(ALL_ROLE.map(each => `${each.folder}/${each.name}`).sort())
    // The addresses take the generated passwords, and the API starts with what was generated.
    expect(first.DATABASE_URL).toBe(`postgres://shade:${first.SHADE_DB_PASSWORD}@postgres:5432/shade`)
    expect(first.REDIS_URL).toBe(`redis://:${first.REDIS_PASSWORD}@redis:6379`)
    const config = loadConfig(first)
    expect(config.APP_SECRET).toBe(first.APP_SECRET)
    expect(Buffer.from(first.SHADE_BACKUP_KEY!, 'base64')).toHaveLength(32)

    const restart = start(dir)
    expect(readEnvFiles(restart)).toBeNull()
    for (const { name } of ALL_ROLE) expect(restart[name] === first[name], name).toBe(true)
    expect(restart.DATABASE_URL === first.DATABASE_URL).toBe(true)
  })

  it('take what is set instead, an empty value counting as unset, and write nothing for it', () => {
    const dir = instanceDir()
    const set = 's'.repeat(48)
    const env = start(dir, { APP_SECRET: set, SHADE_DB_PASSWORD: 'setdbpassword', REDIS_PASSWORD: '', REDIS_URL: 'redis://:fromurl@redis:6379' })
    expect(readEnvFiles(env)).toBeNull()
    expect(env.APP_SECRET).toBe(set)
    expect(env.DATABASE_URL).toBe('postgres://shade:setdbpassword@postgres:5432/shade')
    // A blanked variable is generated; an address with its own password keeps it.
    expect(env.REDIS_PASSWORD).toMatch(/^[0-9a-f]{64}$/)
    expect(env.REDIS_URL).toBe('redis://:fromurl@redis:6379')
    expect(existsSync(fileOf(dir, secret('APP_SECRET')))).toBe(false)
    expect(existsSync(fileOf(dir, secret('SHADE_DB_PASSWORD')))).toBe(false)

    // Set after a first start that generated it: the set one wins, the file stays.
    const later = start(dir, { REDIS_PASSWORD: 'setlater' })
    expect(readEnvFiles(later)).toBeNull()
    expect(later.REDIS_URL).toBe('redis://:setlater@redis:6379')
  })

  it('fill a blanked variable from the env file too', () => {
    const file = join(folder(), 'shade.env')
    writeFileSync(file, `APP_SECRET=${'f'.repeat(48)}\n`, { mode: 0o600 })
    const env = start(instanceDir(), { SHADE_ENV_FILE: file, APP_SECRET: '' })
    expect(readEnvFiles(env)).toBeNull()
    expect(env.APP_SECRET).toBe('f'.repeat(48))
  })

  it('are only read when not generating, as the doctor reads them', () => {
    const dir = instanceDir()
    const env = start(dir)
    expect(readEnvFiles(env, { generate: false })).toBeNull()
    expect(env.APP_SECRET).toBeUndefined()
    expect(files(dir)).toEqual([])
  })

  it('refuse an empty file rather than starting with an empty secret', () => {
    const dir = instanceDir()
    writeFileSync(fileOf(dir, secret('APP_SECRET')), '\n')
    expect(readEnvFiles(start(dir))).toMatch(/APP_SECRET in SHADE_SECRETS_DIR is empty/)
  })

  it('stop the start when the folder cannot be written, naming the secret, never a value', () => {
    expect(readEnvFiles(start(join(scratch, 'not-there')))).toMatch(/^APP_SECRET cannot be generated in SHADE_SECRETS_DIR: ENOENT$/)
  })

  it('are the same for containers that start at once', async () => {
    const dir = instanceDir()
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
    const here = INSTANCE_SECRETS.map(each => readOrCreateSecretFile(dir, each))
    expect(hashes[0]).toBe(createHash('sha256').update(here.join('\n')).digest('hex'))
    // Nothing left aside: only the secrets themselves.
    expect(files(dir)).toEqual(INSTANCE_SECRETS.map(each => `${each.folder}/${each.name}`).sort())
  }, 20_000)

  it('lose what a stopped generation left aside, and nothing else', () => {
    const dir = instanceDir()
    readOrCreateSecretFile(dir, secret('APP_SECRET'))
    writeFileSync(join(dir, 'backup', '.aside.SHADE_BACKUP_KEY.1.abc'), 'half')
    expect(removeLeftovers(dir)).toEqual(['backup/.aside.SHADE_BACKUP_KEY.1.abc'])
    expect(files(dir)).toEqual(['app/APP_SECRET'])
  })

  it.skipIf(process.platform === 'win32')('are readable by their owner only, and Redis\'s password by the group Redis shares', () => {
    const dir = instanceDir()
    for (const each of INSTANCE_SECRETS) readOrCreateSecretFile(dir, each)
    for (const each of INSTANCE_SECRETS) {
      expect(statSync(fileOf(dir, each)).mode & 0o777, each.name).toBe(each.name === 'REDIS_PASSWORD' ? 0o440 : 0o400)
    }
  })

  it('keep the database\'s superuser password out of every API container, and the backup key out of the public one', () => {
    const read = () => 'x'.repeat(32)
    const loads = (role: string) => {
      const env = start(instanceDir(), { SHADE_API_ROLE: role })
      return { names: resolveSecrets(env, read).map(source => source.name), env }
    }
    for (const role of ['admin', 'public', 'worker', 'all']) expect(loads(role).names, role).not.toContain('POSTGRES_PASSWORD')
    const pub = loads('public')
    expect(pub.names.sort()).toEqual(['APP_SECRET', 'REDIS_PASSWORD', 'SHADE_DB_PASSWORD'])
    expect(pub.env.SHADE_BACKUP_KEY).toBeUndefined()
    expect(pub.env.REHEARSAL_POSTGRES_PASSWORD).toBeUndefined()
    expect(loads('admin').names).toContain('SHADE_BACKUP_KEY')
    expect(loads('admin').names).not.toContain('REHEARSAL_POSTGRES_PASSWORD')
    expect(loads('worker').names).toEqual(expect.arrayContaining(['SHADE_BACKUP_KEY', 'REHEARSAL_POSTGRES_PASSWORD']))
    // The database's own and the backup's live in folders of their own, which the public role does not mount.
    expect(secret('POSTGRES_PASSWORD').folder).toBe('database')
    expect(secret('SHADE_BACKUP_KEY').folder).toBe('backup')
    expect(secret('REHEARSAL_POSTGRES_PASSWORD').folder).toBe('backup')
  })

  it('tie a confirmed copy to the values of APP_SECRET and the backup key, never holding either', () => {
    const env = { APP_SECRET: 'a'.repeat(48), SHADE_BACKUP_KEY: 'b'.repeat(44) }
    const fingerprint = keptSecretsFingerprint(env)!
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(keptSecretsFingerprint({ ...env })).toBe(fingerprint)
    expect(keptSecretsFingerprint({ ...env, SHADE_BACKUP_KEY: 'c'.repeat(44) })).not.toBe(fingerprint)
    expect(keptSecretsFingerprint({ ...env, APP_SECRET: 'd'.repeat(48) })).not.toBe(fingerprint)
    // The public role, which has no backup key, cannot tell.
    expect(keptSecretsFingerprint({ APP_SECRET: env.APP_SECRET })).toBeNull()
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
