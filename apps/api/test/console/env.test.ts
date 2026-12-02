import { describe, expect, it } from 'vitest'
import { ENV_NAMES } from '../../src/config.ts'
import { runEnv, type EnvDeps } from '../../src/console/env.ts'

/* `node console/env.mjs`: the API's variables for an env file's editor (Shade Desk), and a candidate file checked. */

const run = (argv: string[], files: Record<string, string> = {}) => {
  const out: string[] = []
  const err: string[] = []
  const deps: EnvDeps = {
    readFile: (path) => {
      if (!(path in files)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return files[path]!
    },
    out: line => out.push(line),
    err: line => err.push(line)
  }
  return { code: runEnv(argv, deps), out, err }
}

const VALID = 'DATABASE_URL=postgres://shade:db-password-1@localhost:5432/shade\nAPP_SECRET=the app secret of at least thirty-two characters\nREDIS_URL=redis://:redis-password-1@localhost:6379\nSHADE_API_URL=https://admin.example.com\n'

describe('env', () => {
  it('lists every variable the API reads with its description, whether it is a secret and whether it is required', () => {
    const { code, out } = run(['--json'])
    expect(code).toBe(0)
    const { variables } = JSON.parse(out[0]!) as { variables: { name: string, description: string, secret: boolean, required: boolean }[] }
    expect(variables.map(each => each.name)).toEqual(ENV_NAMES)
    for (const each of variables) expect(each.description, each.name).not.toBe('')
    const byName = new Map(variables.map(each => [each.name, each]))
    expect(byName.get('DATABASE_URL')).toMatchObject({ secret: true, required: true })
    expect(byName.get('REDIS_URL')).toMatchObject({ secret: true, required: true })
    expect(byName.get('APP_SECRET')).toMatchObject({ secret: true, required: true })
    expect(byName.get('SHADE_BACKUP_KEY')).toMatchObject({ secret: true, required: false })
    expect(byName.get('STORAGE_S3_SECRET_ACCESS_KEY')).toMatchObject({ secret: true, required: false })
    // It has a default for development, but production refuses to start without it.
    expect(byName.get('SHADE_API_URL')).toMatchObject({ secret: false, required: true })
    expect(byName.get('SHADE_BACKUP_REHEARSAL_DATABASE_URL')).toMatchObject({ secret: true })
  })

  it('lists them one per line without --json', () => {
    const { code, out } = run([])
    expect(code).toBe(0)
    expect(out).toHaveLength(ENV_NAMES.length)
    expect(out.find(line => line.startsWith('APP_SECRET '))).toMatch(/^APP_SECRET \(required\) \(secret\): Signs sessions/)
  })

  it('passes a file the API starts with', () => {
    expect(run(['--check', 'site.env', '--json'], { 'site.env': VALID })).toMatchObject({ code: 0, out: ['{"ok":true,"problems":[],"secrets":[]}'] })
    expect(run(['--check', 'site.env'], { 'site.env': VALID }).out).toEqual(['The API starts with this file.'])
  })

  it('names each variable a file gets wrong, and never repeats a secret', () => {
    const file = `${VALID}SHADE_BACKUP_URL=s3://backups\nSHADE_BACKUP_KEY=not-a-key-but-secret-looking\nSHADE_BACKUP_KEEP_DAILY=0\n`
    const { code, out } = run(['--check', 'site.env', '--json'], { 'site.env': file })
    expect(code).toBe(1)
    const { ok, problems } = JSON.parse(out[0]!) as { ok: boolean, problems: { name: string | null, message: string }[] }
    expect(ok).toBe(false)
    expect(problems.map(problem => problem.name)).toEqual(expect.arrayContaining(['SHADE_BACKUP_KEY', 'SHADE_BACKUP_S3_ACCESS_KEY_ID', 'SHADE_BACKUP_KEEP_DAILY']))
    expect(out.join()).not.toContain('secret-looking')
    expect(out.join()).not.toContain('db-password-1')
  })

  it('flags a file without SHADE_API_URL, which production refuses to start without', () => {
    const without = VALID.replace('SHADE_API_URL=https://admin.example.com\n', '')
    const { code, out } = run(['--check', 'site.env', '--json'], { 'site.env': without })
    expect(code).toBe(1)
    const { problems } = JSON.parse(out[0]!) as { problems: { name: string | null, message: string }[] }
    expect(problems).toEqual([{ name: 'SHADE_API_URL', message: expect.stringContaining('not set') }])
    expect(run(['--check', 'site.env'], { 'site.env': `${without}SHADE_API_URL=\n` }).code).toBe(1)
  })

  it('does not apply production-only checks to a file that leaves NODE_ENV out: dev plugins are for the editor to merge', () => {
    const { code, out } = run(['--check', 'site.env', '--json'], { 'site.env': `${VALID}SHADE_DEV_PLUGINS=../plugins/example
` })
    expect(JSON.parse(out[0]!)).toMatchObject({ ok: true })
    expect(code).toBe(0)
    // With NODE_ENV=production in the file itself, they are refused.
    expect(run(['--check', 'site.env'], { 'site.env': `${VALID}NODE_ENV=production
SHADE_DEV_PLUGINS=../plugins/example
` }).out.join()).toContain('SHADE_DEV_PLUGINS is for development only')
  })

  it('hides a secret a message would repeat', () => {
    // The password's unencoded `@` and `/` make the rest of the address read as its database.
    const { out } = run(['--check', 'site.env'], { 'site.env': VALID.replace('redis-password-1', 'pw@host/leak-1') })
    expect(out.join('\n')).toContain('REDIS_URL')
    expect(out.join('\n')).not.toContain('leak-1')
  })

  it('takes the secrets a file leaves to SHADE_SECRETS_DIR as generated on the first start, and says which were set', () => {
    const file = 'SHADE_SECRETS_DIR=/app/secrets\nDATABASE_URL=postgres://shade@postgres:5432/shade\nREDIS_URL=redis://redis:6379\nREDIS_PASSWORD=redis-password-1\nSHADE_API_URL=https://admin.example.com\n'
    const { code, out } = run(['--check', 'shade.env', '--json'], { 'shade.env': file })
    expect(code).toBe(0)
    const report = JSON.parse(out[0]!) as { ok: boolean, secrets: { name: string, origin: string }[] }
    expect(report.ok).toBe(true)
    expect(report.secrets).toContainEqual({ name: 'APP_SECRET', origin: 'generated' })
    expect(report.secrets).toContainEqual({ name: 'SHADE_BACKUP_KEY', origin: 'generated' })
    expect(report.secrets).toContainEqual({ name: 'REDIS_PASSWORD', origin: 'set' })
    const text = run(['--check', 'shade.env'], { 'shade.env': file }).out
    expect(text[0]).toBe('The API starts with this file.')
    expect(text).toContain('Set in this file: REDIS_PASSWORD.')
    expect(text.join('\n')).not.toContain('redis-password-1')
    // Without the folder, APP_SECRET is still required.
    expect(run(['--check', 'shade.env'], { 'shade.env': file.replace('SHADE_SECRETS_DIR=/app/secrets\n', '') }).code).toBe(1)
  })

  it('refuses a file it cannot read, and a wrong usage', () => {
    expect(run(['--check', 'missing.env'])).toMatchObject({ code: 1, err: ['missing.env cannot be read: ENOENT'] })
    expect(run(['--check']).code).toBe(1)
    expect(run(['--what']).code).toBe(1)
  })
})
