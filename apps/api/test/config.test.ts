import { describe, expect, it, vi } from 'vitest'
import { legacyEnvWarnings, loadConfig, REDIS_URL_MISSING, redisUrlProblem } from '../src/config'

describe('legacyEnvWarnings', () => {
  it('names each variable still called LEGACY_ and what SHADE reads instead', () => {
    expect(legacyEnvWarnings({ LEGACY_API_ROLE: 'all', SHADE_API_URL: 'x', PATH: '/bin' })).toEqual([
      'LEGACY_API_ROLE is ignored: SHADE reads SHADE_API_ROLE (compare your .env with .env.example)'
    ])
  })

  it('says nothing for a current environment', () => {
    expect(legacyEnvWarnings({ SHADE_API_ROLE: 'all' })).toEqual([])
  })
})

/** What loadConfig prints before it exits, for an environment it refuses. */
function refusal(env: NodeJS.ProcessEnv): string[] {
  const errors: string[] = []
  const error = vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit')
  })
  try {
    expect(() => loadConfig(env)).toThrow('exit')
    return errors
  } finally {
    error.mockRestore()
    exit.mockRestore()
  }
}

const BASE = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32) }

// Scaffold (plugin platform, Phase 3): added cases as `it.todo`, filled in when each is built. The tests above keep
// their assertions.
describe('the plugin platform\'s settings (decisions 0003, 0007)', () => {
  it('refuses to start without REDIS_URL', () => {
    expect(refusal(BASE)).toEqual([`[config] REDIS_URL: ${REDIS_URL_MISSING}`])
    expect(refusal({ ...BASE, REDIS_URL: '' })).toEqual([`[config] REDIS_URL: ${REDIS_URL_MISSING}`])
    // The message names the development Redis.
    expect(REDIS_URL_MISSING).toContain('docker compose up -d redis')
    expect(loadConfig({ ...BASE, REDIS_URL: 'redis://:secret@redis:6379' }).REDIS_URL).toBe('redis://:secret@redis:6379')
  })

  it('refuses a Redis address without a password, of another kind, or with a database that is not a number', () => {
    expect(redisUrlProblem('redis://redis:6379')).toContain('needs the password')
    expect(redisUrlProblem('redis://user@redis:6379')).toContain('needs the password')
    expect(redisUrlProblem('http://:secret@redis:6379')).toContain('redis:// or rediss://')
    expect(redisUrlProblem('redis:6379')).toBeTruthy()
    expect(redisUrlProblem('redis://:secret@redis:6379/cache')).toContain('database is a number')
    for (const good of ['redis://:secret@redis:6379', 'rediss://default:secret@redis.example:6380/2', 'redis://:secret@localhost']) expect(redisUrlProblem(good), good).toBeNull()
    expect(refusal({ ...BASE, REDIS_URL: 'redis://localhost:6379' })[0]).toContain('[config] REDIS_URL: REDIS_URL needs the password')
  })

  it('reads SHADE_PLUGIN_APPROVAL as off by default', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).pluginApprovals).toBe(false)
    expect(loadConfig({ ...BASE, ...redis, SHADE_PLUGIN_APPROVAL: 'true' }).pluginApprovals).toBe(true)
    for (const off of ['false', '0', '']) expect(loadConfig({ ...BASE, ...redis, SHADE_PLUGIN_APPROVAL: off }).pluginApprovals, off).toBe(false)
  })

  it('reads the host of the services (decision 0024): both its address and token, or neither', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    const token = 't'.repeat(40)
    expect(loadConfig({ ...BASE, ...redis }).serviceHost).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, SHADE_HOST_URL: 'http://shade-host:8090/', SHADE_HOST_TOKEN: token }).serviceHost).toEqual({ url: 'http://shade-host:8090', token })
    expect(refusal({ ...BASE, ...redis, SHADE_HOST_URL: 'http://shade-host:8090' })).toEqual(['[config] SHADE_HOST_TOKEN: SHADE_HOST_URL and SHADE_HOST_TOKEN go together: set both to run services, or neither'])
    expect(refusal({ ...BASE, ...redis, SHADE_HOST_TOKEN: token })).toEqual(['[config] SHADE_HOST_URL: SHADE_HOST_URL and SHADE_HOST_TOKEN go together: set both to run services, or neither'])
    expect(refusal({ ...BASE, ...redis, SHADE_HOST_URL: 'http://shade-host:8090', SHADE_HOST_TOKEN: 'short' })[0]).toContain('at least 32 characters')
    expect(refusal({ ...BASE, ...redis, SHADE_HOST_URL: 'ftp://shade-host', SHADE_HOST_TOKEN: token })[0]).toContain('SHADE_HOST_URL')
  })

  it('reads SHADE_PROXY_SECRET as off by default, and refuses one shorter than 32 characters', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).SHADE_PROXY_SECRET).toBe('')
    expect(loadConfig({ ...BASE, ...redis, SHADE_PROXY_SECRET: 'p'.repeat(32) }).SHADE_PROXY_SECRET).toBe('p'.repeat(32))
    expect(refusal({ ...BASE, ...redis, SHADE_PROXY_SECRET: 'short' })[0]).toContain('SHADE_PROXY_SECRET must be at least 32 characters')
  })
})

describe('KEEP_ALIVE_TIMEOUT_MS', () => {
  const env = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379' }

  it('is 125 seconds by default, above Traefik\'s 90 s and Caddy\'s 2 minutes, and can be changed', () => {
    expect(loadConfig(env).KEEP_ALIVE_TIMEOUT_MS).toBe(125_000)
    expect(loadConfig({ ...env, KEEP_ALIVE_TIMEOUT_MS: '185000' }).KEEP_ALIVE_TIMEOUT_MS).toBe(185_000)
  })

  it('refuses a value below Node\'s own 5 s, above 280 s or not a whole number', () => {
    for (const bad of ['4999', '280001', '65.5', 'soon']) {
      expect(refusal({ ...env, KEEP_ALIVE_TIMEOUT_MS: bad })[0], bad).toMatch(/^\[config\] KEEP_ALIVE_TIMEOUT_MS: /)
    }
  })
})
