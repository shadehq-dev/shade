import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_CADDYFILE, main, OWNERS, type InstallDeps } from '../../src/console/install.ts'
import { LETS_ENCRYPT, LETS_ENCRYPT_STAGING } from '../../src/deploy/caddy.ts'
import { envFileProblem } from '../../src/env-file.ts'

/* `shade install` and `shade update`'s files in /etc/shade, written into a scratch folder. */

const deployDir = fileURLToPath(new URL('../../../../deploy/server', import.meta.url))
const IMAGE = 'ghcr.io/shadehq-dev/shade:0.1.0'

let dir: string
let owners: Map<string, readonly [number, number]>
let lines: string[]
let deps: InstallDeps

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shade-install-'))
  owners = new Map()
  lines = []
  deps = { deployDir, chown: (path, uid, gid) => void owners.set(path.replace(/\.new$/, '').slice(dir.length + 1).replaceAll('\\', '/'), [uid, gid]), out: line => void lines.push(line) }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = (...args: string[]) => main([...args, '--dir', dir], deps)
const read = (path: string) => readFileSync(join(dir, path), 'utf8')
const installArgs = ['--api-domain', 'api.example.com', '--admin-domain', 'admin.example.com', '--site-domain', 'www.example.com', '--email', 'ops@example.com', '--image', IMAGE]

describe('shade install\'s files', () => {
  it('writes SHADE\'s env file with the passwords Postgres and Redis get, and the domains as SHADE\'s addresses', () => {
    expect(run(...installArgs)).toBe(0)
    const env = parseEnv(read('shade.env'))
    const database = new URL(env.DATABASE_URL!)
    expect(`${database.username}@${database.host}${database.pathname}`).toBe('shade_app@postgres:5432/shade')
    expect(database.password).toBe(read('shade-db-password'))
    // The owner's and the backup role's addresses are in files of their own, for the admin and the worker only.
    expect(env.DATABASE_OWNER_URL).toBeUndefined()
    expect(env.DATABASE_BACKUP_URL).toBeUndefined()
    const owner = new URL(parseEnv(read('shade-owner.env')).DATABASE_OWNER_URL!)
    expect(`${owner.username}@${owner.host}${owner.pathname}`).toBe('shade@postgres:5432/shade')
    expect(owner.password).toBe(read('shade-db-owner-password'))
    const backup = new URL(parseEnv(read('shade-backup.env')).DATABASE_BACKUP_URL!)
    expect(`${backup.username}@${backup.host}${backup.pathname}`).toBe('shade_backup@postgres:5432/shade')
    expect(backup.password).toBe(read('shade-db-backup-password'))
    expect(new Set([database.password, owner.password, backup.password]).size).toBe(3)
    expect(new URL(env.REDIS_URL!).password).toBe(/^requirepass (\S+)$/m.exec(read('redis.conf'))![1])
    expect(read('postgres-password')).toMatch(/^[0-9a-f]{64}$/)
    expect(read('postgres-password')).not.toBe(read('shade-db-password'))
    expect(env.APP_SECRET!.length).toBeGreaterThanOrEqual(32)
    expect([env.SHADE_API_URL, env.SHADE_ADMIN_URL, env.SHADE_ACCOUNT_URL]).toEqual(['https://api.example.com', 'https://admin.example.com', 'https://www.example.com'])
    // The container role is the compose file's.
    expect(env.SHADE_API_ROLE).toBeUndefined()
    expect(new URL(env.SHADE_BACKUP_REHEARSAL_DATABASE_URL!).password).toBe(read('rehearsal-password'))
    expect(read('redis.conf')).toMatch(/^maxmemory-policy noeviction$/m)
  })

  it('gives each secret to the container that reads it only', () => {
    run(...installArgs)
    expect(Object.fromEntries(owners)).toEqual({
      'caddy-data': OWNERS.caddy,
      'shade.env': OWNERS.shade,
      'shade-owner.env': OWNERS.shade,
      'shade-backup.env': OWNERS.shade,
      'postgres-password': OWNERS.postgres,
      'shade-db-password': OWNERS.postgres,
      'shade-db-owner-password': OWNERS.postgres,
      'shade-db-backup-password': OWNERS.postgres,
      'rehearsal-password': OWNERS.postgres,
      'redis.conf': OWNERS.valkey,
      'caddy/lb-cookie': OWNERS.caddy,
      '.env': OWNERS.root,
      'compose.yml': OWNERS.root,
      'caddy/Caddyfile': OWNERS.root
    })
    // The mode bits are Linux's and macOS's; SHADE checks them when it reads its env file.
    if (process.platform !== 'win32') {
      for (const secret of ['shade.env', 'shade-owner.env', 'shade-backup.env', 'postgres-password', 'shade-db-password', 'shade-db-owner-password', 'shade-db-backup-password', 'rehearsal-password', 'redis.conf', 'caddy/lb-cookie']) expect(statSync(join(dir, secret)).mode & 0o777, secret).toBe(0o600)
      expect(statSync(join(dir, 'caddy-data')).mode & 0o777).toBe(0o700)
      const stat = statSync(join(dir, 'shade.env'))
      expect(envFileProblem(join(dir, 'shade.env'), { isFile: stat.isFile(), mode: stat.mode })).toBeNull()
    }
  })

  it('copies the image\'s compose file and writes the proxy\'s files and the settings, with no secret in them', () => {
    run(...installArgs)
    expect(read('compose.yml')).toBe(readFileSync(join(deployDir, 'compose.yml'), 'utf8'))
    expect(read('caddy/Caddyfile')).toContain('www.example.com {')
    expect(read('caddy/Caddyfile')).toContain(`acme_ca ${LETS_ENCRYPT}`)
    const settings = parseEnv(read('.env'))
    expect(settings).toMatchObject({ COMPOSE_PROJECT_NAME: 'shade', COMPOSE_PROFILES: 'proxy', SHADE_IMAGE: IMAGE, SHADE_PROFILE: 'split', SHADE_API_DOMAIN: 'api.example.com' })
    expect(read('caddy/lb-cookie')).toMatch(/^lb_policy cookie shade_admin [0-9a-f]{64}\n$/)
    for (const secret of ['shade-db-password', 'shade-db-owner-password', 'shade-db-backup-password', 'postgres-password', 'rehearsal-password', 'caddy/lb-cookie']) {
      for (const file of ['.env', 'compose.yml', 'caddy/Caddyfile']) expect(read(file), `${secret} in ${file}`).not.toContain(read(secret))
    }
    expect(read('compose.override.yml')).toContain('services: {}')
  })

  it('sets up the small profile without a rehearsal database, and Let\'s Encrypt\'s staging on request', () => {
    expect(run('--api-domain', 'api.example.com', '--email', 'ops@example.com', '--image', IMAGE, '--small', '--staging')).toBe(0)
    expect(read('compose.yml')).toBe(readFileSync(join(deployDir, 'compose.small.yml'), 'utf8'))
    expect(existsSync(join(dir, 'rehearsal-password'))).toBe(false)
    expect(parseEnv(read('shade.env')).SHADE_BACKUP_REHEARSAL_DATABASE_URL).toBeUndefined()
    expect(read('caddy/Caddyfile')).toContain(`acme_ca ${LETS_ENCRYPT_STAGING}`)
    expect(read('caddy/Caddyfile')).toContain('dynamic a shade 4000 {')
  })

  it('refuses a folder that has a server, writing nothing; --force writes the generated files again but keeps every secret', () => {
    run(...installArgs)
    const secrets = ['shade.env', 'shade-owner.env', 'shade-backup.env', 'postgres-password', 'shade-db-password', 'shade-db-owner-password', 'shade-db-backup-password', 'rehearsal-password', 'redis.conf', 'caddy/lb-cookie'].map(file => [file, read(file)])
    writeFileSync(join(dir, 'compose.override.yml'), 'services:\n  site:\n    image: site\n')
    writeFileSync(join(dir, 'caddy', 'Caddyfile.local'), 'mine')
    writeFileSync(join(dir, 'caddy', 'Caddyfile'), 'edited')
    expect(run(...installArgs)).toBe(1)
    expect(lines.at(-1)).toMatch(/has a SHADE server already .*nothing was written/)
    expect(read('caddy/Caddyfile')).toBe('edited')
    expect(run(...installArgs, '--force')).toBe(0)
    expect(read('caddy/Caddyfile')).toContain('api.example.com {')
    expect(read('caddy/Caddyfile.local')).toBe('mine')
    expect(secrets.map(([file]) => [file, read(file!)])).toEqual(secrets)
    expect(read('compose.override.yml')).toContain('image: site')
    expect(lines.at(-2)).toMatch(/keeping shade\.env, postgres-password/)
  })

  it('prints the exact settings and environment it will write before writing anything, and never a password file\'s value', () => {
    expect(run(...installArgs)).toBe(0)
    // Everything printed before the "Wrote the server's files" line is the preview.
    const all = lines.join('\n')
    const preview = all.slice(0, all.indexOf('Wrote the server\'s files'))
    expect(preview.startsWith('The server\'s settings and environment, written before anything starts:\n')).toBe(true)
    // The settings (.env) and each env file, exactly as they go to disk.
    const shadeEnv = preview.slice(preview.indexOf('--- shade.env '))
    expect(shadeEnv).toContain(`DATABASE_URL=postgres://shade_app:${read('shade-db-password')}@postgres:5432/shade`)
    expect(shadeEnv).toContain(read('shade.env').trimEnd())
    expect(preview.slice(preview.indexOf('--- .env '))).toContain(read('.env').trimEnd())
    expect(preview.slice(preview.indexOf('--- shade-owner.env '))).toContain(read('shade-owner.env').trimEnd())
    // The password files are named, their value never printed.
    expect(preview).toContain('postgres-password: a generated secret (mode 600, postgres); its value is not printed.')
    expect(preview).toContain('redis.conf: a generated secret')
    expect(preview).not.toContain(read('postgres-password'))
    expect(preview).not.toContain(`requirepass ${new URL(parseEnv(read('shade.env')).REDIS_URL!).password}`)
    // The compose file and the Caddyfile are named as written from the image, not dumped.
    expect(preview).toContain('compose.yml: written from this image')
    expect(preview).toContain('caddy/Caddyfile: written from this image')
  })

  it.each([
    [['--api-domain', 'https://api.example.com/'], /not a domain name/],
    [['--api-domain', 'api.example.com', '--site-domain', 'api.example.com'], /must differ/],
    [['--api-domain', 'api.example.com`) || Host(`evil.example'], /not a domain name/],
    [['--api-domain', 'api.example.com', '--email', 'nobody'], /--email is required/]
  ])('refuses %j', (args, message) => {
    const withDefaults = [...args, ...args.includes('--email') ? [] : ['--email', 'ops@example.com'], '--image', IMAGE]
    expect(run(...withDefaults)).toBe(1)
    expect(lines.join('\n')).toMatch(message)
    expect(existsSync(join(dir, 'shade.env'))).toBe(false)
  })
})

describe('shade update\'s files', () => {
  it('writes the compose file, the proxy\'s files and the image again from the settings, and touches no secret', () => {
    run(...installArgs, '--staging')
    const env = read('shade.env')
    writeFileSync(join(dir, 'compose.yml'), 'old')
    expect(run('--refresh', '--image', 'ghcr.io/shadehq-dev/shade:0.2.0')).toBe(0)
    expect(read('compose.yml')).toBe(readFileSync(join(deployDir, 'compose.yml'), 'utf8'))
    // `.env` keeps naming the running image until `shade update` has succeeded and moves `.env.new` over it.
    expect(parseEnv(read('.env')).SHADE_IMAGE).toBe(IMAGE)
    expect(parseEnv(read('.env.new')).SHADE_IMAGE).toBe('ghcr.io/shadehq-dev/shade:0.2.0')
    expect(parseEnv(read('.env.new')).SHADE_ADMIN_DOMAIN).toBe('admin.example.com')
    expect(read('caddy/Caddyfile.new')).toContain(LETS_ENCRYPT_STAGING)
    expect(read('shade.env')).toBe(env)
  })

  it('keeps the stickiness policy file, and makes one for a server that has none yet', () => {
    run(...installArgs)
    const secret = read('caddy/lb-cookie')
    expect(run('--refresh', '--image', IMAGE)).toBe(0)
    expect(read('caddy/lb-cookie')).toBe(secret)
    rmSync(join(dir, 'caddy', 'lb-cookie'))
    expect(run('--refresh', '--image', IMAGE)).toBe(0)
    expect(read('caddy/lb-cookie')).toMatch(/^lb_policy cookie shade_admin [0-9a-f]{64}\n$/)
    expect(read('caddy/lb-cookie')).not.toBe(secret)
    expect(owners.get('caddy/lb-cookie')).toEqual(OWNERS.caddy)
  })

  it('refuses a folder `shade install` did not set up', () => {
    expect(run('--refresh', '--image', IMAGE)).toBe(1)
    expect(lines.at(-1)).toMatch(/set the server up with `shade install` first/)
  })
})

describe('the proxy\'s files', () => {
  it('creates caddy/Caddyfile.local with a comment line, and a refresh leaves it and the live Caddyfile alone, writing the new one beside them', () => {
    run(...installArgs)
    expect(read('caddy/Caddyfile.local')).toBe(`${LOCAL_CADDYFILE}\n`)
    writeFileSync(join(dir, 'caddy', 'Caddyfile.local'), 'header X-Mine 1')
    const live = read('caddy/Caddyfile')
    expect(run('--refresh', '--image', IMAGE, '--staging')).toBe(0)
    expect(read('caddy/Caddyfile.local')).toBe('header X-Mine 1')
    expect(read('caddy/Caddyfile')).toBe(live)
    expect(read('caddy/Caddyfile.new')).toContain('acme_ca')
    expect(existsSync(join(dir, 'caddy', 'Caddyfile.new.new'))).toBe(false)
  })

  it.each(['ops@example.com\nimport x', 'ops{env.APP_SECRET}@example.com', 'ops@example.com"', 'o`ps@example.com', 'ops@exam$ple.com'])('refuses the email %j', (email) => {
    const args = installArgs.map((arg, index) => installArgs[index - 1] === '--email' ? email : arg)
    expect(run(...args)).toBe(1)
    expect(lines.join('\n')).toMatch(/--email is required/)
    expect(existsSync(join(dir, 'caddy', 'Caddyfile'))).toBe(false)
  })

  it.each(['https://acme.example.com/dir"', 'https://acme.example.com/{env.HOME}', 'http://acme.example.com/dir'])('refuses the ACME server %s', (server) => {
    expect(run(...installArgs, '--acme-server', server)).toBe(1)
    expect(lines.join('\n')).toMatch(/--acme-server must be an https address/)
    expect(existsSync(join(dir, 'caddy', 'Caddyfile'))).toBe(false)
  })
})
