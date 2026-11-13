import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * The deployment template (deploy/compose.yml, decision 0019) keeps the settings an instance must have. It is
 * read as Docker Compose reads it (`docker compose config`), so what is checked is what would run; the release smoke
 * test (scripts/deploy-smoke.mjs) then starts the image with it.
 */

const root = fileURLToPath(new URL('../..', import.meta.url))

interface Service {
  image?: string
  ports?: unknown[]
  read_only?: boolean
  tmpfs?: string[]
  volumes?: { type: string, source?: string, target: string }[]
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
  depends_on?: Record<string, { condition: string }>
  stop_grace_period?: string
  healthcheck?: { test: string[] }
}

function template(): Record<string, Service> {
  const env = { ...process.env, POSTGRES_PASSWORD: 'password', REDIS_PASSWORD: 'redispassword', APP_SECRET: 'x'.repeat(48), SHADE_API_URL: 'https://admin.example.test' }
  const result = spawnSync('docker', ['compose', '-p', 'shade-template-test', '-f', `${root}deploy/compose.yml`, 'config', '--format', 'json'], { env, encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`docker compose could not read deploy/compose.yml: ${result.error?.message ?? result.stderr}`)
  return (JSON.parse(result.stdout) as { services: Record<string, Service> }).services
}

const services = template()
const compose = readFileSync(`${root}deploy/compose.yml`, 'utf8')
const API = ['admin', 'public', 'worker'] as const

describe('the deployment template (decision 0019)', () => {
  it('runs Postgres, Redis and the three container roles as separate containers', () => {
    expect(Object.keys(services).sort()).toEqual(['admin', 'postgres', 'postgres-rehearsal', 'public', 'redis', 'worker'])
    for (const role of API) expect(services[role]!.environment?.SHADE_API_ROLE).toBe(role)
    // Only the admin role migrates; the public and worker roles start after it.
    expect(services.admin!.environment?.MIGRATE_ON_START).toBe('true')
    for (const role of ['public', 'worker'] as const) {
      expect(services[role]!.environment?.MIGRATE_ON_START).toBe('false')
      expect(services[role]!.depends_on?.admin?.condition).toBe('service_healthy')
    }
    // `all` (everything in one process) is for development only (decision 0002 point 3).
    for (const [name, service] of Object.entries(services)) expect(service.environment?.SHADE_API_ROLE, name).not.toBe('all')
  })

  it.each(API)('gives the %s role time to stop after its own deadline (SHADE_STOP_GRACE_MS, 30 seconds; decision 0002 point 15)', (name) => {
    expect(services[name]!.stop_grace_period).toBe('40s')
    expect(services[name]!.environment?.SHADE_STOP_GRACE_MS ?? '30000').toBe('30000')
  })

  it('has the image check readiness, /health, the answer the depends_on conditions wait for', () => {
    const dockerfile = readFileSync(new URL('../../apps/api/Dockerfile', import.meta.url), 'utf8')
    expect(dockerfile).toContain('127.0.0.1:4000/health\')')
  })

  it('always has a worker: the same image and settings, the instance\'s database and Redis, no port, and time to end a run (decision 0002 point 3)', () => {
    const worker = services.worker!
    expect(worker.image).toBe(services.admin!.image)
    expect(worker.environment?.DATABASE_URL).toBe(services.admin!.environment?.DATABASE_URL)
    expect(worker.environment?.REDIS_URL).toBe(services.admin!.environment?.REDIS_URL)
    expect(worker.environment?.APP_SECRET).toBe(services.admin!.environment?.APP_SECRET)
    expect(worker.ports ?? []).toEqual([])
    // The schedules' runs get 30 seconds to end (the scheduler's stop), inside the container's stop grace.
    expect(worker.stop_grace_period).toBe('40s')
    // The media its schedules clean up are the admin's; its server packages are its own, in memory.
    expect(worker.volumes?.map(volume => `${volume.source}:${volume.target}`)).toEqual(['data:/app/data'])
    expect(worker.environment?.PLUGIN_PACKAGES_DIR).toBe('/app/packages/plugin-packages')
  })

  it('publishes no port, the database\'s least of all', () => {
    for (const [name, service] of Object.entries(services)) expect(service.ports ?? [], name).toEqual([])
  })

  it('pins Postgres and Redis by their digests', () => {
    expect(services.postgres!.image).toMatch(/^postgres:18-alpine@sha256:[0-9a-f]{64}$/)
    expect(services['postgres-rehearsal']!.image).toBe(services.postgres!.image)
    // Postgres 18's image keeps its data in /var/lib/postgresql/18/docker: a volume at the old .../data would leave the
    // data outside it, lost with the container.
    expect(services.postgres!.volumes?.map(volume => `${volume.source}:${volume.target}`)).toEqual(['postgres:/var/lib/postgresql'])
    // Valkey, the BSD-licensed server of the Redis protocol (decision 0003).
    expect(services.redis!.image).toMatch(/^valkey\/valkey:[0-9.]+-alpine@sha256:[0-9a-f]{64}$/)
  })

  it('runs Redis with a password, refusing writes when full instead of evicting, and keeping nothing on disk (decision 0003)', () => {
    const redis = services.redis!
    const command = [redis.command ?? []].flat().join(' ')
    // The password comes from the environment, not the command line, and is required.
    expect(redis.environment?.VALKEYCLI_AUTH).toBe('redispassword')
    expect(command).toContain('--requirepass "$$VALKEYCLI_AUTH"')
    // An evicted lease would let a schedule run twice: a full Redis fails writes loudly instead.
    expect(command).toMatch(/--maxmemory \d+mb/)
    expect(command).toContain('--maxmemory-policy noeviction')
    // Everything in it can be rebuilt (decision 0003 point 5).
    expect(command).toContain('--appendonly no')
    expect(command).toContain('--save ""')
    // Its own unprivileged user, every capability dropped, a read-only filesystem.
    expect(redis.user).toBe('valkey')
    expect(redis.cap_drop).toEqual(['ALL'])
    expect(redis.read_only).toBe(true)
  })

  it.each(API)('gives the %s role the instance\'s Redis, and starts it once Redis is healthy', (name) => {
    expect(services[name]!.environment?.REDIS_URL).toBe('redis://:redispassword@redis:6379')
    expect(services[name]!.depends_on?.redis?.condition).toBe('service_healthy')
  })

  it.each(API)('gives the %s role a read-only filesystem, writable only in its data and /tmp', (name) => {
    const service = services[name]!
    expect(service.read_only).toBe(true)
    expect(service.tmpfs?.map(mount => mount.split(':')[0])).toContain('/tmp')
    const writable = [...(service.volumes ?? []).map(volume => volume.target), ...(service.tmpfs ?? []).map(mount => mount.split(':')[0])]
    // The worker's server packages are on a tmpfs of their own (`/app/packages`).
    expect(writable.filter(path => path !== '/tmp' && path !== '/app/data' && !(name === 'worker' && path === '/app/packages'))).toEqual([])
    // The admin's data is a named volume (media, plugin packages); never a folder of the host.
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
      expect(service.restart, name).toBe('unless-stopped')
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

  it('asks for a database password the database address can hold', () => {
    // The password goes into DATABASE_URL as it is: a '/', '+' or '=' (base64) breaks the address, and the API does not start.
    const hint = /POSTGRES_PASSWORD:\?Set POSTGRES_PASSWORD \(([^)]*)\)/.exec(readFileSync(`${root}deploy/compose.yml`, 'utf8'))?.[1]
    expect(hint).toMatch(/^openssl rand -hex \d+$/)
    expect(services.admin!.environment?.DATABASE_URL).toBe('postgres://shade:password@postgres:5432/shade')
    const password = 'a1'.repeat(32)
    expect(new URL(`postgres://shade:${password}@postgres:5432/shade`).password).toBe(password)
  })

  it('ships a second Postgres for the weekly restore rehearsal, apart from the instance\'s database (decision 0003 point 9.7)', () => {
    const rehearsal = services['postgres-rehearsal']!
    expect(rehearsal.image).toBe(services.postgres!.image)
    expect(rehearsal.ports ?? []).toEqual([])
    // Its own volume, user, database and (by default) the instance's password: nothing is shared with the database of record.
    expect(rehearsal.volumes?.map(volume => `${volume.source}:${volume.target}`)).toEqual(['rehearsal:/var/lib/postgresql'])
    expect(rehearsal.environment).toMatchObject({ POSTGRES_USER: 'rehearsal', POSTGRES_DB: 'rehearsal', POSTGRES_PASSWORD: 'password' })
    // The worker's rehearsal points at it, and never at the instance's own database.
    const worker = services.worker!.environment!
    expect(worker.SHADE_BACKUP_REHEARSAL_DATABASE_URL).toBe('postgres://rehearsal:password@postgres-rehearsal:5432/rehearsal')
    expect(worker.SHADE_BACKUP_REHEARSAL_DATABASE_URL).not.toBe(worker.DATABASE_URL)
    // The admin migrates, so it takes the backup before a new image's migrations; the public role needs no backup settings.
    expect(services.admin!.environment?.SHADE_BACKUP_BEFORE_MIGRATE).toBe('true')
    expect(services.public!.environment?.SHADE_BACKUP_URL).toBeUndefined()
  })

  it('connects SHADE as a role that is not a superuser, made by an init script, and keeps the bootstrap superuser to itself (decision 0003 point 9, step 3)', () => {
    const postgres = services.postgres!
    // The image's bootstrap user is a superuser: only the init script and the health check meet it, never SHADE.
    expect(postgres.environment).toMatchObject({ POSTGRES_USER: 'postgres', POSTGRES_DB: 'postgres' })
    for (const role of API) expect(services[role]!.environment?.DATABASE_URL, role).toBe('postgres://shade:password@postgres:5432/shade')
    expect(postgres.configs).toEqual([{ source: 'postgres-init', target: '/docker-entrypoint-initdb.d/10-shade-role.sh' }])
    const script = compose.slice(compose.indexOf('\n  postgres-init:'), compose.indexOf('\nvolumes:\n  postgres:'))
    // The role may log in and is none of the rest; it owns its database, so pg_dump and pg_restore work as it.
    expect(script).toContain('CREATE ROLE shade LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD')
    expect(script).toContain('CREATE DATABASE shade OWNER shade;')
    expect(script).not.toMatch(/(?<!NO)(SUPERUSER|CREATEDB|CREATEROLE)/)
    // The password reaches psql as a variable, never inside the SQL text.
    expect(script).toContain(':\'password\'')
    // Ready only when the real server answers: not the temporary one the image runs while it makes the role.
    expect(String(services.postgres!.healthcheck?.test)).toContain('-h 127.0.0.1')
  })

  it('asks for a Redis password its address can hold', () => {
    const hint = /REDIS_PASSWORD:\?Set REDIS_PASSWORD \(([^)]*)\)/.exec(readFileSync(`${root}deploy/compose.yml`, 'utf8'))?.[1]
    expect(hint).toMatch(/^openssl rand -hex \d+$/)
  })
})
