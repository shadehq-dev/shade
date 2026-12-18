import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { behindProxyCaddyfile } from '../../apps/api/src/deploy/caddy.ts'
import { DATABASE_ROLES, databaseRolesSql } from '../../shade/kernel/db/roles.ts'

/*
 * The deployment template (deploy/compose.yml, decision 0018) and its small profile (deploy/compose.small.yml, decision
 * 0004 point 3) keep the settings an instance must have. Each is read as Docker Compose reads it (`docker compose config`), so what is checked is what would run; the release smoke
 * test (scripts/deploy-smoke.mjs) then starts the image with it.
 */

const root = fileURLToPath(new URL('../..', import.meta.url))

interface Service {
  image?: string
  ports?: unknown[]
  read_only?: boolean
  tmpfs?: string[]
  volumes?: { type: string, source?: string, target: string, read_only?: boolean }[]
  cap_drop?: string[]
  cap_add?: string[]
  security_opt?: string[]
  mem_limit?: string | number
  cpus?: number | string
  pids_limit?: number
  privileged?: boolean
  network_mode?: string
  restart?: string
  environment?: Record<string, string | null>
  configs?: { source: string, target: string }[]
  user?: string
  command?: string[] | string
  entrypoint?: string[] | string
  depends_on?: Record<string, { condition: string }>
  stop_grace_period?: string
  healthcheck?: { test: string[] }
}

/** The template as Compose reads it with only SHADE_API_URL set, as on a first start, or with `set` too. */
function template(file = 'compose.yml', set: Record<string, string> = {}, withApiUrl = true): Record<string, Service> {
  const env = { ...process.env, ...withApiUrl ? { SHADE_API_URL: 'https://admin.example.test' } : {}, ...set }
  const result = spawnSync('docker', ['compose', '-p', 'shade-template-test', '-f', `${root}deploy/${file}`, 'config', '--format', 'json'], { env, encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`docker compose could not read deploy/${file}: ${result.error?.message ?? result.stderr}`)
  return (JSON.parse(result.stdout) as { services: Record<string, Service> }).services
}

const services = template()
const compose = readFileSync(`${root}deploy/compose.yml`, 'utf8')
const API = ['admin', 'public', 'worker'] as const

describe('the deployment template (decision 0018)', () => {
  it('runs Postgres, Redis and the three container roles as separate containers', () => {
    expect(Object.keys(services).sort()).toEqual(['admin', 'postgres', 'postgres-rehearsal', 'public', 'redis', 'router', 'secrets', 'worker'])
    for (const role of API) expect(services[role]!.environment?.SHADE_API_ROLE).toBe(role)
    // Only the admin role migrates; the public and worker roles start after it.
    expect(services.admin!.environment?.MIGRATE_ON_START).toBe('true')
    for (const role of ['public', 'worker'] as const) {
      expect(services[role]!.environment?.MIGRATE_ON_START).toBe('false')
      expect(services[role]!.depends_on?.admin?.condition).toBe('service_healthy')
    }
    // `all` (everything in one process) is the small profile's, compose.small.yml (decision 0004 point 3).
    for (const [name, service] of Object.entries(services)) expect(service.environment?.SHADE_API_ROLE, name).not.toBe('all')
  })

  // The drain delay (3 seconds) and the role's deadline (SHADE_STOP_GRACE_MS: 120 seconds on admin, which takes uploads,
  // else 30), with a margin; the roles' own defaults (apps/api/src/config.ts) are what the template relies on.
  it.each([['admin', '2m10s', 'admin'], ['public', '40s', 'public'], ['worker', '40s', 'worker']] as const)('gives the %s role %s to stop, after its drain delay and its own deadline (decision 0004 point 13)', (name, grace) => {
    expect(services[name]!.stop_grace_period).toBe(grace)
    expect(services[name]!.environment?.SHADE_STOP_GRACE_MS).toBeUndefined()
    expect(services[name]!.environment?.SHADE_DRAIN_DELAY_MS).toBeUndefined()
  })

  it('has the image check readiness, /health, the answer the depends_on conditions wait for', () => {
    const dockerfile = readFileSync(new URL('../../apps/api/Dockerfile', import.meta.url), 'utf8')
    // On the port of its own when the container has one (the own-server template), else on the API's.
    expect(dockerfile).toContain('fetch(\'http://127.0.0.1:\' + (process.env.SHADE_HEALTH_PORT || 4000) + \'/health\')')
  })

  it('leaves the health port unset on Coolify template, where Traefik keeps an unready container out of its routes', () => {
    for (const role of API) expect(services[role]!.environment?.SHADE_HEALTH_PORT, role).toBeUndefined()
  })

  it.each([['compose.yml', ['admin', 'public']], ['compose.small.yml', ['shade']]] as const)('has the own-server template (%s) listen when ready: the routed roles get a health port of their own', (file, names) => {
    const own = template(`server/${file}`, { SHADE_IMAGE: 'shade:test' })
    for (const name of names) expect(own[name]!.environment?.SHADE_HEALTH_PORT, name).toBe('4001')
    // Nothing publishes it: only Caddy publishes ports.
    for (const [name, service] of Object.entries(own)) expect(JSON.stringify(service.ports ?? []), name).not.toContain('4001')
  })

  it('always has a worker: the same image and settings, the instance\'s database and Redis, no port, and time to end a run (decision 0004 point 3)', () => {
    const worker = services.worker!
    expect(worker.image).toBe(services.admin!.image)
    expect(worker.environment?.DATABASE_URL).toBe(services.admin!.environment?.DATABASE_URL)
    expect(worker.environment?.REDIS_URL).toBe(services.admin!.environment?.REDIS_URL)
    expect(worker.environment?.APP_SECRET).toBe(services.admin!.environment?.APP_SECRET)
    expect(worker.ports ?? []).toEqual([])
    // The schedules' runs get 30 seconds to end (the scheduler's stop), inside the container's stop grace.
    expect(worker.stop_grace_period).toBe('40s')
    // The media its schedules clean up are the admin's; its server packages are its own, in memory.
    expect(worker.volumes?.map(volume => `${volume.source}:${volume.target}`)).toEqual(['data:/app/data', 'secrets:/app/secrets/app', 'secrets-backup:/app/secrets/backup', 'secrets-backup-role:/app/secrets/backup-role'])
    expect(worker.environment?.MODULE_PACKAGES_DIR).toBe('/app/packages/module-packages')
  })

  it('has a router as the one address: the host\'s domain goes to it alone, and admin and public get none', () => {
    const router = services.router!
    // Coolify reads the domain from this variable's name: the service `router`, and the port Caddy listens on.
    expect(Object.keys(router.environment ?? {})).toEqual(['CADDYFILE', 'SERVICE_URL_ROUTER_8080'])
    for (const role of API) {
      expect(Object.keys(services[role]!.environment ?? {}).filter(name => name.startsWith('SERVICE_')), role).toEqual([])
      expect(services[role]!.ports ?? [], role).toEqual([])
    }
    // Hardened like the own server's Caddy: its own user, no capabilities, read-only, no volume, no secret.
    expect(router.image).toBe(serverTemplate('compose.yml').caddy!.image)
    expect(router.user).toBe('1001:1001')
    expect(router.read_only).toBe(true)
    expect(router.cap_drop).toEqual(['ALL'])
    expect(router.security_opt).toEqual(['no-new-privileges:true'])
    expect(router.volumes ?? []).toEqual([])
    expect(router.depends_on ?? {}).toEqual({})
  })

  it('holds the router\'s Caddyfile as the generator writes it, the routes shade install uses', () => {
    const written = behindProxyCaddyfile()
    expect(services.router!.environment?.CADDYFILE, `deploy/compose.yml's router CADDYFILE differs from behindProxyCaddyfile(); it should read:
${written}`).toBe(written)
    // Read-only, so no `configs:` entry (Compose creates inline content by writing it into the container): the command writes the variable to /tmp (`$$` is Compose's escape for the shell's `$`).
    expect(services.router!.configs ?? []).toEqual([])
    expect(services.router!.command).toEqual(['sh', '-c', 'printf %s "$$CADDYFILE" > /tmp/Caddyfile && exec caddy run --config /tmp/Caddyfile --adapter caddyfile'])
    expect(written).toContain('handle /api/v1/account/* {')
    expect(written).not.toContain('tls')
  })

  it('takes the addresses from the router\'s domain, with no `:?` for Coolify to store as a value, and keeps its defaults overridable', () => {
    // Neither file has Compose's required form: SHADE itself refuses to start in production without an address.
    for (const file of ['compose.yml', 'compose.small.yml']) expect(readFileSync(`${root}deploy/${file}`, 'utf8'), file).not.toContain(':?')
    // The domain given to the router arrives as SERVICE_FQDN_ROUTER (bare domain); SERVICE_URL_ROUTER_8080 carries
    // the internal port and must not reach the addresses (observed on Coolify: the owner link came out with :8080).
    const fromRouter = template('compose.yml', { SERVICE_FQDN_ROUTER: 'shade.example.test', SERVICE_URL_ROUTER_8080: 'https://shade.example.test:8080' }, false)
    for (const role of API) {
      expect(fromRouter[role]!.environment?.SHADE_API_URL, role).toBe('https://shade.example.test')
      expect(fromRouter[role]!.environment?.SHADE_ADMIN_URL, role).toBe('https://shade.example.test')
    }
    // An address the operator sets wins.
    expect(template('compose.yml', { SERVICE_FQDN_ROUTER: 'shade.example.test', SHADE_API_URL: 'https://api.example.test' }, false).admin!.environment?.SHADE_API_URL).toBe('https://api.example.test')
    // No domain and no address: empty, and SHADE refuses to start in production without an address.
    expect(template('compose.yml', { SERVICE_URL_ROUTER_8080: 'https://10.0.0.5:8080' }, false).admin!.environment?.SHADE_API_URL).toBe('')
    // Defaults stay overridable: SHADE reads an empty value as unset, so Coolify's blank leaves the default in force.
    const worker = services.worker!.environment!
    expect(compose).toContain('SHADE_BACKUP_CRON: ${SHADE_BACKUP_CRON:-0 3 * * *}')
    expect(template('compose.yml', { SHADE_BACKUP_CRON: '0 4 * * *' }).worker!.environment?.SHADE_BACKUP_CRON).toBe('0 4 * * *')
    expect(worker.SHADE_BACKUP_CRON).toBe('0 3 * * *')
    // The one default written out: SHADE's own default for the rehearsal's database is empty.
    expect(worker.SHADE_BACKUP_REHEARSAL_DATABASE_URL).toBe('postgres://rehearsal@postgres-rehearsal:5432/rehearsal')
    expect([worker.SHADE_BACKUP_KEEP_DAILY, worker.SHADE_BACKUP_KEEP_WEEKLY, worker.SHADE_BACKUP_KEEP_MONTHLY]).toEqual(['7', '4', '6'])
    for (const role of API) expect([services[role]!.environment?.SHADE_PACKAGE_APPROVAL, services[role]!.environment?.SHADE_OIDC_REQUIRED], role).toEqual(['false', 'false'])
    // SHADE_FLAVOUR (batch RS6d) passes through empty by default ("ask" on the first run), and a set value wins.
    for (const file of ['compose.yml', 'compose.small.yml'] as const) {
      const own = template(file)
      const roles = file === 'compose.yml' ? API : (['shade'] as const)
      for (const role of roles) expect(own[role]!.environment?.SHADE_FLAVOUR, `${file} ${role}`).toBe('')
      const withFlavour = template(file, { SHADE_FLAVOUR: 'website' })
      for (const role of roles) expect(withFlavour[role]!.environment?.SHADE_FLAVOUR, `${file} ${role}`).toBe('website')
    }
    // The image is a plain reference Coolify lists as a variable, the release to run; SHADE_IMAGE_DIGEST is optional and
    // pins it (`image@sha256:…` when set, the tag as it is when empty).
    expect(compose).toContain('image: ${SHADE_IMAGE}')
    expect(compose).not.toMatch(/SHADE_IMAGE:-/)
    expect(compose.match(/image: \$\{SHADE_IMAGE\}.*/g)).toHaveLength(2)
    for (const line of compose.match(/image: \$\{SHADE_IMAGE\}.*/g) ?? []) expect(line).toBe('image: ${SHADE_IMAGE}${SHADE_IMAGE_DIGEST:+@${SHADE_IMAGE_DIGEST}}')
    expect(compose).not.toMatch(/SHADE_IMAGE_DIGEST:(\?|-)/)
    for (const file of ['compose.yml', 'compose.small.yml'] as const) {
      const text = readFileSync(`${root}deploy/${file}`, 'utf8')
      expect(text.match(/image: \$\{SHADE_IMAGE\}.*/g), file).toHaveLength(2)
    }
  })

  it('publishes no port, the database\'s least of all', () => {
    for (const [name, service] of Object.entries(services)) expect(service.ports ?? [], name).toEqual([])
  })

  it('pins Postgres and Redis by their digests', () => {
    expect(services.postgres!.image).toMatch(/^postgres:18-alpine@sha256:[0-9a-f]{64}$/)
    expect(services['postgres-rehearsal']!.image).toBe(services.postgres!.image)
    // Postgres 18's image keeps its data in /var/lib/postgresql/18/docker: a volume at the old .../data would leave the
    // data outside it, lost with the container.
    expect(services.postgres!.volumes?.map(volume => `${volume.source}:${volume.target}`)).toEqual(['postgres:/var/lib/postgresql', 'secrets:/run/shade-secrets/app', 'secrets-owner:/run/shade-secrets/owner', 'secrets-backup-role:/run/shade-secrets/backup-role', 'secrets-database:/run/shade-secrets/database'])
    // Valkey, the BSD-licensed server of the Redis protocol (decision 0007).
    expect(services.redis!.image).toMatch(/^valkey\/valkey:[0-9.]+-alpine@sha256:[0-9a-f]{64}$/)
  })

  it('runs Redis with a password, refusing writes when full instead of evicting, and keeping nothing on disk (decision 0007)', () => {
    const redis = services.redis!
    const command = [redis.command ?? []].flat().join(' ')
    // The password is REDIS_PASSWORD when set, its generated file when not; never written in the file.
    expect(command).toContain('VALKEYCLI_AUTH="$${REDIS_PASSWORD:-$$(cat /run/shade-secrets/app/REDIS_PASSWORD)}"')
    expect(command).toContain('--requirepass "$$VALKEYCLI_AUTH"')
    expect(String(redis.healthcheck?.test)).toContain('cat /run/shade-secrets/app/REDIS_PASSWORD')
    // An evicted lease would let a schedule run twice: a full Redis fails writes loudly instead.
    expect(command).toMatch(/--maxmemory \d+mb/)
    expect(command).toContain('--maxmemory-policy noeviction')
    // Everything in it can be rebuilt (decision 0007 point 5).
    expect(command).toContain('--appendonly no')
    expect(command).toContain('--save ""')
    // Its own unprivileged user, every capability dropped, a read-only filesystem.
    expect(redis.user).toBe('valkey')
    expect(redis.cap_drop).toEqual(['ALL'])
    expect(redis.read_only).toBe(true)
  })

  it.each(API)('gives the %s role the instance\'s Redis, and starts it once Redis is healthy', (name) => {
    expect(services[name]!.environment?.REDIS_URL).toBe('redis://redis:6379')
    expect(services[name]!.depends_on?.redis?.condition).toBe('service_healthy')
  })

  it.each(API)('gives the %s role a read-only filesystem, writable only in its data and /tmp', (name) => {
    const service = services[name]!
    expect(service.read_only).toBe(true)
    expect(service.tmpfs?.map(mount => mount.split(':')[0])).toContain('/tmp')
    const writable = [...(service.volumes ?? []).filter(volume => !volume.read_only).map(volume => volume.target), ...(service.tmpfs ?? []).map(mount => mount.split(':')[0])]
    // The worker's server packages are on a tmpfs of their own (`/app/packages`); the admin writes the backup target into
    // the backup secrets folder (console/backup-target.ts), which the worker only reads.
    expect(writable.filter(path => path !== '/tmp' && path !== '/app/data' && !(name === 'worker' && path === '/app/packages') && !(name === 'admin' && path === '/app/secrets/backup'))).toEqual([])
    // The admin's data is a named volume (media, module packages); never a folder of the host.
    for (const volume of service.volumes ?? []) expect(volume.type, volume.target).toBe('volume')
  })

  it.each(API)('drops every capability of the %s role and allows no new privileges', (name) => {
    const service = services[name]!
    expect(service.cap_drop).toEqual(['ALL'])
    expect(service.cap_add ?? []).toEqual([])
    expect(service.security_opt).toContain('no-new-privileges:true')
  })

  it('limits every container\'s memory, CPU and processes, and restarts it unless stopped', () => {
    for (const [name, service] of Object.entries(services)) {
      expect(Number(service.mem_limit), name).toBeGreaterThan(0)
      expect(Number(service.cpus), name).toBeGreaterThan(0)
      expect(service.pids_limit, name).toBeGreaterThan(0)
      // `secrets` runs once per start and exits.
      expect(service.restart, name).toBe(name === 'secrets' ? 'no' : 'unless-stopped')
      expect(service.security_opt, name).toContain('no-new-privileges:true')
    }
  })

  it('never runs a container privileged, on the host\'s network, or with the Docker socket', () => {
    for (const [name, service] of Object.entries(services)) {
      expect(service.privileged ?? false, name).toBe(false)
      expect(service.network_mode ?? 'default', name).not.toBe('host')
      for (const volume of service.volumes ?? []) expect(volume.source ?? '', name).not.toMatch(/docker\.sock/)
    }
  })

  it('generates the secrets on the first start, before anything else, and asks the operator for none (decision 0004 point 17)', () => {
    const secrets = services.secrets!
    expect(secrets.image).toBe(services.admin!.image)
    expect([secrets.command ?? []].flat()).toEqual(['node', 'console/generate-secrets.mjs'])
    expect(secrets.environment?.SHADE_SECRETS_DIR).toBe('/app/secrets')
    expect(secrets.volumes?.map(volume => `${volume.source}:${volume.target}:${volume.read_only ?? false}`)).toEqual(['secrets:/app/secrets/app:false', 'secrets-owner:/app/secrets/owner:false', 'secrets-backup:/app/secrets/backup:false', 'secrets-backup-role:/app/secrets/backup-role:false', 'secrets-database:/app/secrets/database:false'])
    expect(secrets.cap_drop).toEqual(['ALL'])
    expect(secrets.read_only).toBe(true)
    // Every other container waits for it, and reads the same volume, read-only; the admin writes the backup target in the
    // backup one (see the next test).
    for (const [name, service] of Object.entries(services)) {
      // The router holds no secret and starts without waiting for them: it only forwards.
      if (name === 'secrets' || name === 'router') continue
      expect(service.depends_on?.secrets?.condition, name).toBe('service_completed_successfully')
      const mounts = service.volumes?.filter(volume => volume.source?.startsWith('secrets')) ?? []
      expect(mounts.length, name).toBeGreaterThan(0)
      for (const mount of mounts) expect(mount.read_only, `${name} ${mount.source}`).toBe(name === 'admin' && mount.source === 'secrets-backup' ? undefined : true)
    }
    // No `:?` left: Compose reads the file with SHADE_API_URL alone, and an address without a password takes the generated one.
    expect(compose).not.toMatch(/(APP_SECRET|PASSWORD):\?/)
    for (const role of API) {
      expect(services[role]!.environment?.SHADE_SECRETS_DIR, role).toBe('/app/secrets')
      expect(services[role]!.environment?.APP_SECRET, role).toBe('')
    }
  })

  it('mounts each secrets volume only where it is read: the superuser\'s password in Postgres alone, the backup key never in public', () => {
    const mounting = (volume: string) => Object.entries(services).filter(([, service]) => service.volumes?.some(each => each.source === volume)).map(([name]) => name).sort()
    expect(mounting('secrets-database')).toEqual(['postgres', 'secrets'])
    // The database owner's password: the admin, which migrates, and Postgres, which makes the role.
    expect(mounting('secrets-owner')).toEqual(['admin', 'postgres', 'secrets'])
    // The backup key and the bucket's keys never reach the database of record: the backup role's password is apart.
    expect(mounting('secrets-backup')).toEqual(['admin', 'postgres-rehearsal', 'secrets', 'worker'])
    expect(mounting('secrets-backup-role')).toEqual(['postgres', 'secrets', 'worker'])
    expect(mounting('secrets')).toEqual(['admin', 'postgres', 'public', 'redis', 'secrets', 'worker'])
    expect(services.public!.environment?.SHADE_BACKUP_KEY).toBeUndefined()
    // Only the admin writes in it (the backup target); every other container reads it.
    const writing = Object.entries(services).filter(([name, service]) => name !== 'secrets' && service.volumes?.some(each => each.source === 'secrets-backup' && !each.read_only)).map(([name]) => name)
    expect(writing).toEqual(['admin'])
  })

  it('leaves the backup target\'s variables empty unless set, so the backup-target command\'s file is not shadowed by a default', () => {
    for (const role of ['admin', 'worker'] as const) {
      for (const name of ['SHADE_BACKUP_URL', 'SHADE_BACKUP_S3_ENDPOINT', 'SHADE_BACKUP_S3_REGION', 'SHADE_BACKUP_S3_ACCESS_KEY_ID', 'SHADE_BACKUP_S3_SECRET_ACCESS_KEY', 'SHADE_BACKUP_S3_FORCE_PATH_STYLE']) {
        expect(services[role]!.environment?.[name], `${role} ${name}`).toBe('')
      }
    }
  })

  it('passes a secret set in the environment to every container that uses it, where it wins over the generated one', () => {
    const set = template('compose.yml', { APP_SECRET: 'x'.repeat(48), SHADE_DB_PASSWORD: 'dbpassword', SHADE_DB_OWNER_PASSWORD: 'ownerpassword', SHADE_DB_BACKUP_PASSWORD: 'backuppassword', REDIS_PASSWORD: 'redispassword', POSTGRES_PASSWORD: 'superpassword' })
    for (const name of ['secrets', ...API]) expect(set[name]!.environment?.APP_SECRET, name).toBe('x'.repeat(48))
    for (const name of ['secrets', 'postgres', ...API]) expect(set[name]!.environment?.SHADE_DB_PASSWORD, name).toBe('dbpassword')
    // The owner's password reaches the admin alone of SHADE's containers, the backup role's the worker alone.
    for (const name of ['secrets', 'postgres', 'admin']) expect(set[name]!.environment?.SHADE_DB_OWNER_PASSWORD, name).toBe('ownerpassword')
    for (const name of ['secrets', 'postgres', 'worker']) expect(set[name]!.environment?.SHADE_DB_BACKUP_PASSWORD, name).toBe('backuppassword')
    for (const name of ['public', 'worker']) expect(set[name]!.environment?.SHADE_DB_OWNER_PASSWORD, name).toBeUndefined()
    for (const name of ['public', 'admin']) expect(set[name]!.environment?.SHADE_DB_BACKUP_PASSWORD, name).toBeUndefined()
    for (const name of ['secrets', 'redis', ...API]) expect(set[name]!.environment?.REDIS_PASSWORD, name).toBe('redispassword')
    expect(set.postgres!.environment?.POSTGRES_PASSWORD).toBe('superpassword')
    // The bootstrap superuser's password reaches only the database's container and the one that generates.
    for (const role of API) expect(set[role]!.environment?.POSTGRES_PASSWORD, role).toBeUndefined()
  })

  it('ships a second Postgres for the weekly restore rehearsal, apart from the instance\'s database (decision 0007 point 9.7)', () => {
    const rehearsal = services['postgres-rehearsal']!
    expect(rehearsal.image).toBe(services.postgres!.image)
    expect(rehearsal.ports ?? []).toEqual([])
    // Its own volume, user, database and (by default) the instance's password: nothing is shared with the database of record.
    expect(rehearsal.volumes?.map(volume => `${volume.source}:${volume.target}`)).toEqual(['rehearsal:/var/lib/postgresql', 'secrets-backup:/run/shade-secrets/backup'])
    expect(rehearsal.environment).toMatchObject({ POSTGRES_USER: 'rehearsal', POSTGRES_DB: 'rehearsal' })
    expect([rehearsal.entrypoint ?? []].flat().join(' ')).toContain('cat /run/shade-secrets/backup/REHEARSAL_POSTGRES_PASSWORD')
    // The worker's rehearsal points at it, and never at the instance's own database.
    const worker = services.worker!.environment!
    expect(worker.SHADE_BACKUP_REHEARSAL_DATABASE_URL).toBe('postgres://rehearsal@postgres-rehearsal:5432/rehearsal')
    expect(worker.SHADE_BACKUP_REHEARSAL_DATABASE_URL).not.toBe(worker.DATABASE_URL)
    // The admin migrates, so it takes the backup before a new image's migrations; the public role needs no backup settings.
    expect(services.admin!.environment?.SHADE_BACKUP_BEFORE_MIGRATE).toBe('true')
    expect(services.public!.environment?.SHADE_BACKUP_URL).toBeUndefined()
  })

  it('runs SHADE as a role that owns nothing, migrates as the owner and backs up as the backup role, all made by an init script, and keeps the bootstrap superuser to itself (decision 0007 point 9)', () => {
    const postgres = services.postgres!
    // The image's bootstrap user is a superuser: only the init script and the health check meet it, never SHADE.
    expect(postgres.environment).toMatchObject({ POSTGRES_USER: 'postgres', POSTGRES_DB: 'postgres' })
    for (const role of API) expect(services[role]!.environment?.DATABASE_URL, role).toBe('postgres://shade_app@postgres:5432/shade')
    // The owner's address is the admin's alone (it migrates), the backup role's the worker's alone (it backs up).
    expect(API.map(role => services[role]!.environment?.DATABASE_OWNER_URL)).toEqual(['postgres://shade@postgres:5432/shade', undefined, undefined])
    expect(API.map(role => services[role]!.environment?.DATABASE_BACKUP_URL)).toEqual([undefined, undefined, 'postgres://shade_backup@postgres:5432/shade'])
    // Its passwords are read as root, before the image's entrypoint drops to its own user.
    expect([postgres.entrypoint ?? []].flat().join(' ')).toMatch(/cat \/run\/shade-secrets\/database\/POSTGRES_PASSWORD.*cat \/run\/shade-secrets\/app\/SHADE_DB_PASSWORD.*cat \/run\/shade-secrets\/owner\/SHADE_DB_OWNER_PASSWORD.*cat \/run\/shade-secrets\/backup-role\/SHADE_DB_BACKUP_PASSWORD.*exec docker-entrypoint\.sh postgres/)
    expect(postgres.configs).toEqual([{ source: 'postgres-init', target: '/docker-entrypoint-initdb.d/10-shade-roles.sh' }])
    const script = compose.slice(compose.indexOf('\n  postgres-init:'), compose.indexOf('\nvolumes:\n  postgres:'))
    // The roles, the database and the default privileges exactly as SHADE's generator writes them.
    expect(initSql(script)).toBe(databaseRolesSql(DATABASE_ROLES))
    // Development's database (docker-compose.yml) has the same roles, so the dev server runs as the role SHADE runs as.
    expect(initSql(readFileSync(`${root}docker-compose.yml`, 'utf8'))).toBe(databaseRolesSql(DATABASE_ROLES))
    // The flake's first start makes the same, with its names as Nix writes them in (`${owner}`, quoted) and the running
    // role without a password: it signs in by peer authentication.
    const nix = readFileSync(`${root}nix/module.nix`, 'utf8')
    const start = '<<\'SQL\'\n'
    const nixSql = nix.slice(nix.indexOf(start) + start.length, nix.indexOf('\n        SQL\n')).split('\n').map(line => line.replace(/^ {8}/, '')).join('\n')
    expect(nixSql).toBe(databaseRolesSql({ owner: '${owner}', app: '${user}', backup: '${backup}' }, '${user}').replace(' PASSWORD :\'app_password\';', ';'))
    expect(script).not.toMatch(/(?<!NO)(SUPERUSER|CREATEDB|CREATEROLE)/)
    // The passwords reach psql as variables, never inside the SQL text.
    expect(script).toContain('-v owner_password="$$SHADE_DB_OWNER_PASSWORD" -v app_password="$$SHADE_DB_PASSWORD" -v backup_password="$$SHADE_DB_BACKUP_PASSWORD"')
    // Ready only when the real server answers: not the temporary one the image runs while it makes the role.
    expect(String(services.postgres!.healthcheck?.test)).toContain('-h 127.0.0.1')
  })
})

describe('the small profile (deploy/compose.small.yml, decision 0004 point 3)', () => {
  const small = template('compose.small.yml')
  const shade = small.shade!

  it('runs Postgres, Redis and one `all` container, with no scratch database for the restore rehearsal', () => {
    expect(Object.keys(small).sort()).toEqual(['postgres', 'redis', 'secrets', 'shade'])
    expect(shade.environment?.SHADE_API_ROLE).toBe('all')
    // It migrates, as the admin does, and takes the backups and runs the schedules, as the worker does.
    expect(shade.environment?.MIGRATE_ON_START).toBe('true')
    expect(shade.environment?.SHADE_BACKUP_BEFORE_MIGRATE).toBe('true')
    expect(shade.environment?.SHADE_BACKUP_CRON).toBe(services.worker!.environment?.SHADE_BACKUP_CRON)
    expect(shade.environment?.SHADE_BACKUP_REHEARSAL_DATABASE_URL).toBeUndefined()
    expect(shade.depends_on?.postgres?.condition).toBe('service_healthy')
    expect(shade.depends_on?.redis?.condition).toBe('service_healthy')
  })

  it('gives the one container what every API container of the template has', () => {
    const admin = services.admin!
    expect(shade.image).toBe(admin.image)
    for (const key of ['DATABASE_URL', 'REDIS_URL', 'APP_SECRET', 'SHADE_API_URL', 'STORAGE_DRIVER'] as const) expect(shade.environment?.[key], key).toBe(admin.environment?.[key])
    // Every setting the template's roles take, but the role, the worker's own packages folder and the rehearsal's scratch database.
    const own = new Set(['SHADE_API_ROLE', 'MIGRATE_ON_START', 'MODULE_PACKAGES_DIR', 'SHADE_BACKUP_REHEARSAL_DATABASE_URL', 'REHEARSAL_POSTGRES_PASSWORD'])
    const roles = new Set(['admin', 'public', 'worker'].flatMap(role => Object.keys(services[role]!.environment ?? {})).filter(key => !own.has(key)))
    expect([...roles].filter(key => !(key in (shade.environment ?? {})))).toEqual([])
    expect(shade.read_only).toBe(true)
    expect(shade.tmpfs?.map(mount => mount.split(':')[0])).toEqual(['/tmp'])
    expect(shade.volumes?.map(volume => `${volume.type}:${volume.source}:${volume.target}`)).toEqual(['volume:data:/app/data', 'volume:secrets:/app/secrets/app', 'volume:secrets-owner:/app/secrets/owner', 'volume:secrets-backup:/app/secrets/backup', 'volume:secrets-backup-role:/app/secrets/backup-role'])
    expect(shade.cap_drop).toEqual(['ALL'])
    expect(shade.cap_add ?? []).toEqual([])
    expect(shade.security_opt).toContain('no-new-privileges:true')
    // `all` serves the admin, so it gets the admin's deadline and grace (120 and 130 seconds).
    expect(shade.stop_grace_period).toBe('2m10s')
    expect(shade.stop_grace_period).toBe(admin.stop_grace_period)
  })

  it('keeps Postgres, Redis and the secrets\' generation exactly as the template has them', () => {
    for (const name of ['postgres', 'redis', 'secrets']) expect(small[name], name).toEqual(services[name])
    const script = (text: string) => text.slice(text.indexOf('\n  postgres-init:'), text.indexOf('\nvolumes:\n  postgres:'))
    expect(script(readFileSync(`${root}deploy/compose.small.yml`, 'utf8'))).toBe(script(compose))
  })

  it('publishes no port, limits every container, restarts it unless stopped, and runs none privileged', () => {
    for (const [name, service] of Object.entries(small)) {
      expect(service.ports ?? [], name).toEqual([])
      expect(Number(service.mem_limit), name).toBeGreaterThan(0)
      expect(Number(service.cpus), name).toBeGreaterThan(0)
      expect(service.pids_limit, name).toBeGreaterThan(0)
      expect(service.restart, name).toBe(name === 'secrets' ? 'no' : 'unless-stopped')
      expect(service.privileged ?? false, name).toBe(false)
      expect(service.network_mode ?? 'default', name).not.toBe('host')
    }
  })
})

/*
 * The server's compose files (deploy/server/): what `shade install` copies into /etc/shade. The same
 * containers and hardening as the template, behind Caddy, with every secret in a file: the containers' configuration
 * holds none, so `docker inspect` shows none.
 */
type ServerService = Service & { logging?: { driver: string, options?: Record<string, string> }, profiles?: string[], volumes?: { type: string, source?: string, target: string, read_only?: boolean }[] }

function serverTemplate(file: 'compose.yml' | 'compose.small.yml'): Record<string, ServerService> {
  const env = { ...process.env, SHADE_IMAGE: 'shade:test' }
  const result = spawnSync('docker', ['compose', '-p', 'shade-server-test', '--profile', 'proxy', '-f', `${root}deploy/server/${file}`, 'config', '--format', 'json'], { env, encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`docker compose could not read deploy/server/${file}: ${result.error?.message ?? result.stderr}`)
  return (JSON.parse(result.stdout) as { services: Record<string, ServerService> }).services
}

const CADDY = /^caddy:2\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/
/** What a container's configuration may hold: the role and its few settings, never a secret or an address with one. */
/** The SQL of an init script's heredoc, unindented. */
function initSql(script: string): string {
  const lines = script.split('\n')
  const start = lines.findIndex(line => line.includes('<<\'SQL\''))
  const end = lines.findIndex((line, index) => index > start && line.trim() === 'SQL')
  return lines.slice(start + 1, end).map(line => line.replace(/^ {6}/, '')).join('\n')
}

const NOT_SECRET = new Set(['SHADE_ENV_FILE', 'SHADE_API_ROLE', 'MIGRATE_ON_START', 'SHADE_HEALTH_PORT', 'MODULE_PACKAGES_DIR', 'POSTGRES_USER', 'POSTGRES_DB', 'POSTGRES_PASSWORD_FILE'])
const initScript = (text: string) => text.slice(text.indexOf('\n  postgres-init:'), text.indexOf('\nvolumes:\n  postgres:'))

describe.each([
  { file: 'compose.yml' as const, names: ['admin', 'caddy', 'postgres', 'postgres-rehearsal', 'public', 'redis', 'worker'], coolify: () => services },
  { file: 'compose.small.yml' as const, names: ['caddy', 'postgres', 'redis', 'shade'], coolify: () => template('compose.small.yml') }
])('the server\'s deploy/server/$file', ({ file, names, coolify }) => {
  const server = serverTemplate(file)
  const caddy = server.caddy!

  it('runs the template\'s containers with their images, limits and hardening, and Caddy', () => {
    expect(Object.keys(server).sort()).toEqual(names)
    // The server keeps its secrets in files `shade install` writes, so it has no `secrets` container.
    // Nor a `router`: the server's Caddy is its proxy.
    for (const [name, service] of Object.entries(coolify()).filter(([name]) => name !== 'secrets' && name !== 'router')) {
      const own = server[name]!
      if (!service.environment?.SHADE_API_ROLE) expect(own.image, name).toBe(service.image)
      for (const key of ['read_only', 'cap_drop', 'mem_limit', 'cpus', 'pids_limit', 'restart', 'stop_grace_period', 'user', 'tmpfs', 'security_opt'] as const) expect(own[key], `${name} ${key}`).toEqual(service[key])
      expect(own.environment?.SHADE_API_ROLE, name).toBe(service.environment?.SHADE_API_ROLE)
      expect(own.environment?.MIGRATE_ON_START, name).toBe(service.environment?.MIGRATE_ON_START)
      expect(own.environment?.MODULE_PACKAGES_DIR, name).toBe(service.environment?.MODULE_PACKAGES_DIR)
    }
  })

  it('keeps every secret out of the containers\' configuration: SHADE reads its env file, Postgres and Redis their files', () => {
    for (const [name, service] of Object.entries(server)) {
      for (const key of Object.keys(service.environment ?? {})) expect(NOT_SECRET.has(key), `${name} ${key}`).toBe(true)
      expect(JSON.stringify(service.command ?? ''), name).not.toMatch(/requirepass|password/i)
      // Every file mounted from /etc/shade is read only, but Caddy's certificates.
      for (const volume of (service.volumes ?? []).filter(volume => volume.type === 'bind' && volume.target !== '/data')) expect(volume.read_only, `${name} ${volume.target}`).toBe(true)
    }
    for (const [name, service] of Object.entries(server).filter(([, service]) => service.environment?.SHADE_API_ROLE)) {
      // shade.env, then the database owner's address for the container that migrates and the backup role's for the one
      // that backs up, each mounted where it is listed only.
      const files = service.environment!.SHADE_ENV_FILE!.split(',')
      const role = service.environment!.SHADE_API_ROLE!
      expect(files, name).toEqual([
        '/run/shade/shade.env',
        ...role === 'admin' || role === 'all' ? ['/run/shade/shade-owner.env'] : [],
        ...role === 'worker' || role === 'all' ? ['/run/shade/shade-backup.env'] : []
      ])
      expect(service.volumes?.filter(volume => volume.type === 'bind' && volume.target.startsWith('/run/shade/')).map(volume => volume.target), name).toEqual(files)
    }
    expect(server.postgres!.environment?.POSTGRES_PASSWORD_FILE).toBe('/run/secrets/postgres-password')
    expect(server.redis!.volumes?.some(volume => volume.target === '/etc/valkey/valkey.conf')).toBe(true)
  })

  it('publishes 80 and 443 from Caddy only, 443 over UDP too for HTTP/3, and nothing else', () => {
    for (const [name, service] of Object.entries(server).filter(([name]) => name !== 'caddy')) expect(service.ports ?? [], name).toEqual([])
    const ports = (caddy.ports ?? []) as { published: string, target: number, protocol: string }[]
    expect(ports.map(port => `${port.published}:${port.target}/${port.protocol}`).sort()).toEqual(['443:8443/tcp', '443:8443/udp', '80:8080/tcp'])
  })

  it('runs Caddy pinned by digest, in the `proxy` profile, as its own user without capabilities, and no container with the Docker socket', () => {
    expect(caddy.image).toMatch(CADDY)
    expect(caddy.profiles).toEqual(['proxy'])
    // Never SHADE's user (1000), so it can't read shade.env.
    expect(caddy.user).toBe('1001:1001')
    expect(caddy.read_only).toBe(true)
    expect(caddy.cap_drop).toEqual(['ALL'])
    expect(caddy.cap_add ?? []).toEqual([])
    expect(caddy.security_opt).toContain('no-new-privileges:true')
    // Its settings are its file's (deploy/caddy.ts), not flags.
    expect(caddy.command ?? null).toBeNull()
    const bind = (caddy.volumes ?? []).filter(volume => volume.type === 'bind')
    expect(bind.map(volume => `${volume.target}:${volume.read_only ? 'ro' : 'rw'}`).sort()).toEqual(['/data:rw', '/etc/caddy:ro'])
    // The admin API's socket (the Caddyfile's `admin`) is in a tmpfs of this container: no volume, port or other container reaches it.
    expect(caddy.tmpfs?.some(mount => mount.startsWith('/run/caddy:'))).toBe(true)
    for (const [name, service] of Object.entries(server)) {
      expect(service.privileged ?? false, name).toBe(false)
      expect(service.network_mode ?? 'default', name).not.toBe('host')
      for (const volume of service.volumes ?? []) expect(volume.source ?? '', name).not.toMatch(/docker\.sock/)
    }
  })

  it('limits every container\'s logs, memory, CPU and processes, and restarts it unless stopped', () => {
    for (const [name, service] of Object.entries(server)) {
      expect(service.logging, name).toEqual({ driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3' } })
      expect(Number(service.mem_limit), name).toBeGreaterThan(0)
      expect(Number(service.cpus), name).toBeGreaterThan(0)
      expect(service.pids_limit, name).toBeGreaterThan(0)
      expect(service.restart, name).toBe('unless-stopped')
    }
  })

  it('makes SHADE\'s database roles as the template\'s script does, with the passwords from their files', () => {
    const script = initScript(readFileSync(`${root}deploy/server/${file}`, 'utf8'))
    expect(script).toContain('-v owner_password="$$(cat /run/secrets/shade-db-owner-password)" -v app_password="$$(cat /run/secrets/shade-db-password)" -v backup_password="$$(cat /run/secrets/shade-db-backup-password)"')
    expect(initSql(script)).toBe(initSql(initScript(compose)))
    for (const secret of ['shade-db-password', 'shade-db-owner-password', 'shade-db-backup-password']) {
      expect(server.postgres!.volumes?.some(volume => volume.target === `/run/secrets/${secret}` && volume.read_only), secret).toBe(true)
    }
  })
})
