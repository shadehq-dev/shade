import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * The deployment template (deploy/compose.yml, decision 0019) keeps the settings an instance must have. It is
 * read as Docker Compose reads it (`docker compose config`), so what is checked is what would run; the release smoke
 * test (scripts/deploy-smoke.mjs) then starts the image with it.
 */

const root = fileURLToPath(new URL('..', import.meta.url))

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
  user?: string
  command?: string[] | string
  depends_on?: Record<string, { condition: string }>
}

function template(): Record<string, Service> {
  const env = { ...process.env, POSTGRES_PASSWORD: 'password', REDIS_PASSWORD: 'redispassword', APP_SECRET: 'x'.repeat(48), PUBLIC_URL: 'https://admin.example.test' }
  const result = spawnSync('docker', ['compose', '-p', 'shade-template-test', '-f', `${root}deploy/compose.yml`, 'config', '--format', 'json'], { env, encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`docker compose could not read deploy/compose.yml: ${result.error?.message ?? result.stderr}`)
  return (JSON.parse(result.stdout) as { services: Record<string, Service> }).services
}

const services = template()
const API = ['admin', 'public'] as const

describe('the deployment template (decision 0019)', () => {
  it('runs Postgres, Redis and the two roles as separate containers', () => {
    expect(Object.keys(services).sort()).toEqual(['admin', 'postgres', 'public', 'redis'])
    expect(services.admin!.environment?.SHADE_API_ROLE).toBe('admin')
    expect(services.public!.environment?.SHADE_API_ROLE).toBe('public')
    // Only the admin role migrates; the public role starts after it.
    expect(services.admin!.environment?.MIGRATE_ON_START).toBe('true')
    expect(services.public!.environment?.MIGRATE_ON_START).toBe('false')
  })

  it('publishes no port, the database\'s least of all', () => {
    for (const [name, service] of Object.entries(services)) expect(service.ports ?? [], name).toEqual([])
  })

  it('pins Postgres and Redis by their digests', () => {
    expect(services.postgres!.image).toMatch(/^postgres:16-alpine@sha256:[0-9a-f]{64}$/)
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
    expect(writable.filter(path => path !== '/tmp' && path !== '/app/data')).toEqual([])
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

  it('asks for a Redis password its address can hold', () => {
    const hint = /REDIS_PASSWORD:\?Set REDIS_PASSWORD \(([^)]*)\)/.exec(readFileSync(`${root}deploy/compose.yml`, 'utf8'))?.[1]
    expect(hint).toMatch(/^openssl rand -hex \d+$/)
  })
})
