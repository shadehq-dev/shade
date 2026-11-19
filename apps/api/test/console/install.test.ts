import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { main, OWNERS, type InstallDeps } from '../../src/console/install.ts'
import { LETS_ENCRYPT, LETS_ENCRYPT_STAGING } from '../../src/deploy/traefik.ts'
import { envFileProblem } from '../../src/env-file.ts'

/* `shade install` and `shade update`'s files in /etc/shade (plan OS1), written into a scratch folder. */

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

describe('shade install\'s files (plan OS1)', () => {
  it('writes SHADE\'s env file with the passwords Postgres and Redis get, and the domains as SHADE\'s addresses', () => {
    expect(run(...installArgs)).toBe(0)
    const env = parseEnv(read('shade.env'))
    const database = new URL(env.DATABASE_URL!)
    expect(`${database.username}@${database.host}${database.pathname}`).toBe('shade@postgres:5432/shade')
    expect(database.password).toBe(read('shade-db-password'))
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
      'acme': OWNERS.traefik,
      'shade.env': OWNERS.shade,
      'postgres-password': OWNERS.postgres,
      'shade-db-password': OWNERS.postgres,
      'rehearsal-password': OWNERS.postgres,
      'redis.conf': OWNERS.valkey,
      '.env': OWNERS.root,
      'compose.yml': OWNERS.root,
      'traefik.yml': OWNERS.root,
      'routes/shade.yml': OWNERS.root
    })
    // The mode bits are Linux's and macOS's; SHADE checks them when it reads its env file.
    if (process.platform !== 'win32') {
      for (const secret of ['shade.env', 'postgres-password', 'shade-db-password', 'rehearsal-password', 'redis.conf']) expect(statSync(join(dir, secret)).mode & 0o777, secret).toBe(0o600)
      expect(statSync(join(dir, 'acme')).mode & 0o777).toBe(0o700)
      const stat = statSync(join(dir, 'shade.env'))
      expect(envFileProblem(join(dir, 'shade.env'), { isFile: stat.isFile(), mode: stat.mode })).toBeNull()
    }
  })

  it('copies the image\'s compose file and writes the proxy\'s files and the settings, with no secret in them', () => {
    run(...installArgs)
    expect(read('compose.yml')).toBe(readFileSync(join(deployDir, 'compose.yml'), 'utf8'))
    expect(read('routes/shade.yml')).toContain('Host(`www.example.com`)')
    expect(read('traefik.yml')).toContain(`caServer: "${LETS_ENCRYPT}"`)
    const settings = parseEnv(read('.env'))
    expect(settings).toMatchObject({ COMPOSE_PROJECT_NAME: 'shade', COMPOSE_PROFILES: 'proxy', SHADE_IMAGE: IMAGE, SHADE_PROFILE: 'split', SHADE_API_DOMAIN: 'api.example.com' })
    for (const secret of ['shade-db-password', 'postgres-password', 'rehearsal-password']) {
      for (const file of ['.env', 'compose.yml', 'traefik.yml', 'routes/shade.yml']) expect(read(file), `${secret} in ${file}`).not.toContain(read(secret))
    }
    expect(read('compose.override.yml')).toContain('services: {}')
  })

  it('sets up the small profile without a rehearsal database, and Let\'s Encrypt\'s staging on request', () => {
    expect(run('--api-domain', 'api.example.com', '--email', 'ops@example.com', '--image', IMAGE, '--small', '--staging')).toBe(0)
    expect(read('compose.yml')).toBe(readFileSync(join(deployDir, 'compose.small.yml'), 'utf8'))
    expect(existsSync(join(dir, 'rehearsal-password'))).toBe(false)
    expect(parseEnv(read('shade.env')).SHADE_BACKUP_REHEARSAL_DATABASE_URL).toBeUndefined()
    expect(read('traefik.yml')).toContain(`caServer: "${LETS_ENCRYPT_STAGING}"`)
    expect(read('routes/shade.yml')).toContain('url: http://shade:4000')
  })

  it('refuses a folder that has a server, writing nothing; --force writes the generated files again but keeps every secret', () => {
    run(...installArgs)
    const secrets = ['shade.env', 'postgres-password', 'shade-db-password', 'rehearsal-password', 'redis.conf'].map(file => [file, read(file)])
    writeFileSync(join(dir, 'compose.override.yml'), 'services:\n  site:\n    image: site\n')
    writeFileSync(join(dir, 'routes', 'shade.yml'), 'edited')
    expect(run(...installArgs)).toBe(1)
    expect(lines.at(-1)).toMatch(/has a SHADE server already .*nothing was written/)
    expect(read('routes/shade.yml')).toBe('edited')
    expect(run(...installArgs, '--force')).toBe(0)
    expect(read('routes/shade.yml')).toContain('Host(`api.example.com`)')
    expect(secrets.map(([file]) => [file, read(file!)])).toEqual(secrets)
    expect(read('compose.override.yml')).toContain('image: site')
    expect(lines.at(-2)).toMatch(/keeping shade\.env, postgres-password/)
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

describe('shade update\'s files (plan OS1)', () => {
  it('writes the compose file, the proxy\'s files and the image again from the settings, and touches no secret', () => {
    run(...installArgs, '--staging')
    const env = read('shade.env')
    writeFileSync(join(dir, 'compose.yml'), 'old')
    expect(run('--refresh', '--image', 'ghcr.io/shadehq-dev/shade:0.2.0')).toBe(0)
    expect(read('compose.yml')).toBe(readFileSync(join(deployDir, 'compose.yml'), 'utf8'))
    expect(parseEnv(read('.env')).SHADE_IMAGE).toBe('ghcr.io/shadehq-dev/shade:0.2.0')
    expect(parseEnv(read('.env')).SHADE_ADMIN_DOMAIN).toBe('admin.example.com')
    expect(read('traefik.yml')).toContain(LETS_ENCRYPT_STAGING)
    expect(read('shade.env')).toBe(env)
  })

  it('refuses a folder `shade install` did not set up', () => {
    expect(run('--refresh', '--image', IMAGE)).toBe(1)
    expect(lines.at(-1)).toMatch(/set the server up with `shade install` first/)
  })
})
