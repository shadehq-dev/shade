import { describe, expect, it } from 'vitest'
import { groupProblems, isReleaseBuild, loadConfig, problemFamily, readConfig, readReleasePaths, REDIS_URL_MISSING, redisUrlProblem } from '../src/config.ts'
import { refusal, refusalLog } from './testing/config.ts'

const BASE = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32) }

// Scaffold (module platform, Phase 3): added cases as `it.todo`, filled in when each is built. The tests above keep
// their assertions.
describe('the module platform\'s settings (decisions 0007, 0011)', () => {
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
    // Never repeated: with an unencoded `@` and `/` in the password (`pw@host/leak`), part of it is read as the database.
    expect(redisUrlProblem('redis://:pw@host/leak@redis:6379')).not.toContain('leak')
    for (const good of ['redis://:secret@redis:6379', 'rediss://default:secret@redis.example:6380/2', 'redis://:secret@localhost']) expect(redisUrlProblem(good), good).toBeNull()
    expect(refusal({ ...BASE, REDIS_URL: 'redis://localhost:6379' })[0]).toContain('[config] REDIS_URL: REDIS_URL needs the password')
  })

  it('reads SHADE_PACKAGE_APPROVAL as off by default', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).moduleApprovals).toBe(false)
    expect(loadConfig({ ...BASE, ...redis, SHADE_PACKAGE_APPROVAL: 'true' }).moduleApprovals).toBe(true)
    for (const off of ['false', '0', '']) expect(loadConfig({ ...BASE, ...redis, SHADE_PACKAGE_APPROVAL: off }).moduleApprovals, off).toBe(false)
  })

  it('reads SHADE_UPDATE_FEED_URL as no feed by default, and only an https address (batch UP3)', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).updateFeedUrl).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, SHADE_UPDATE_FEED_URL: '' }).updateFeedUrl).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, SHADE_UPDATE_FEED_URL: 'https://updates.example.org/shade.json' }).updateFeedUrl).toBe('https://updates.example.org/shade.json')
    expect(refusal({ ...BASE, ...redis, SHADE_UPDATE_FEED_URL: 'http://updates.example.org/shade.json' }).join(' ')).toMatch(/SHADE_UPDATE_FEED_URL/)
  })

  it('reads SHADE_SMTP_ALLOW_INTERNAL as off by default: an SMTP host inside the network is refused (security review S7)', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).SHADE_SMTP_ALLOW_INTERNAL).toBe(false)
    expect(loadConfig({ ...BASE, ...redis, SHADE_SMTP_ALLOW_INTERNAL: 'true' }).SHADE_SMTP_ALLOW_INTERNAL).toBe(true)
  })

  it('reads SHADE_PROVIDER_URLS as none by default, a module\'s provider by <plugin>.<provider>, and refuses anything else (decision 0013 point 3)', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).providerUrls).toEqual({})
    expect(loadConfig({ ...BASE, ...redis, SHADE_PROVIDER_URLS: 'shop.mollie=http://localhost:4343/v2/, shop.vies=https://proxy.example.test' }).providerUrls)
      .toEqual({ 'shop.mollie': 'http://localhost:4343/v2', 'shop.vies': 'https://proxy.example.test' })
    for (const value of ['mollie=http://localhost', 'shop.mollie=ftp://localhost', 'shop.mollie=https://user:secret@example.test', 'Shop.mollie=https://example.test', 'shop.mollie=not an address']) {
      expect(refusal({ ...BASE, ...redis, SHADE_PROVIDER_URLS: value }).join('\n'), value).toContain('SHADE_PROVIDER_URLS is plugin.provider=address pairs')
    }
  })

  it('reads the OpenTelemetry exporter only from the standard names, and is off without an endpoint (decision 0018 point 11.3)', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).telemetry).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, OTEL_EXPORTER_OTLP_ENDPOINT: '', OTEL_EXPORTER_OTLP_HEADERS: 'a=b' }).telemetry).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.eu:4318/' }).telemetry).toEqual({ endpoint: 'https://otel.example.eu:4318', headers: {}, serviceName: 'shade' })
    expect(loadConfig({ ...BASE, ...redis, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer%20abc, x-team=blue', OTEL_SERVICE_NAME: 'client-a' }).telemetry)
      .toEqual({ endpoint: 'http://collector:4318', headers: { 'authorization': 'Bearer abc', 'x-team': 'blue' }, serviceName: 'client-a' })
    expect(refusal({ ...BASE, ...redis, OTEL_EXPORTER_OTLP_ENDPOINT: 'ftp://collector' })[0]).toContain('OTEL_EXPORTER_OTLP_ENDPOINT')
    expect(refusal({ ...BASE, ...redis, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318', OTEL_EXPORTER_OTLP_HEADERS: 'no pair here' })[0]).toContain('OTEL_EXPORTER_OTLP_HEADERS')
  })

  it('reads the host of the services (decision 0006 point 2): both its address and token, or neither', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    const token = 't'.repeat(40)
    expect(loadConfig({ ...BASE, ...redis }).programHost).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, SHADE_PROGRAMS_URL: 'http://shade-programs:8090/', SHADE_PROGRAMS_TOKEN: token }).programHost).toEqual({ url: 'http://shade-programs:8090', token })
    expect(refusal({ ...BASE, ...redis, SHADE_PROGRAMS_URL: 'http://shade-programs:8090' })).toEqual(['[config] SHADE_PROGRAMS_TOKEN: SHADE_PROGRAMS_URL and SHADE_PROGRAMS_TOKEN go together: set both to run services, or neither'])
    expect(refusal({ ...BASE, ...redis, SHADE_PROGRAMS_TOKEN: token })).toEqual(['[config] SHADE_PROGRAMS_URL: SHADE_PROGRAMS_URL and SHADE_PROGRAMS_TOKEN go together: set both to run services, or neither'])
    expect(refusal({ ...BASE, ...redis, SHADE_PROGRAMS_URL: 'http://shade-programs:8090', SHADE_PROGRAMS_TOKEN: 'short' })[0]).toContain('at least 32 characters')
    expect(refusal({ ...BASE, ...redis, SHADE_PROGRAMS_URL: 'ftp://shade-programs', SHADE_PROGRAMS_TOKEN: token })[0]).toContain('SHADE_PROGRAMS_URL')
  })

  it('reads SHADE_PROXY_SECRET as off by default, and refuses one shorter than 32 characters', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).SHADE_PROXY_SECRET).toBe('')
    expect(loadConfig({ ...BASE, ...redis, SHADE_PROXY_SECRET: 'p'.repeat(32) }).SHADE_PROXY_SECRET).toBe('p'.repeat(32))
    expect(refusal({ ...BASE, ...redis, SHADE_PROXY_SECRET: 'short' })[0]).toContain('SHADE_PROXY_SECRET must be at least 32 characters')
  })

  it('reads SHADE_FLAVOUR as "ask" by default, a flavour id when set, and stops the start on an unknown one (batch RS6d)', () => {
    const redis = { REDIS_URL: 'redis://:secret@redis:6379' }
    expect(loadConfig({ ...BASE, ...redis }).flavour).toBeNull()
    expect(loadConfig({ ...BASE, ...redis, SHADE_FLAVOUR: '' }).flavour).toBeNull()
    for (const id of ['website', 'shop', 'bookings', 'bare'] as const) {
      expect(loadConfig({ ...BASE, ...redis, SHADE_FLAVOUR: id }).flavour, id).toBe(id)
    }
    // An unknown flavour stops the start with a message naming it.
    expect(refusal({ ...BASE, ...redis, SHADE_FLAVOUR: 'everything' }).join(' ')).toContain('SHADE_FLAVOUR')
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

describe('the stop deadline and the drain delay (decision 0004 point 13)', () => {
  const env = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379', SHADE_API_URL: 'https://admin.example.com' }

  it.each([['admin', 120_000], ['all', 120_000], ['public', 30_000], ['worker', 30_000]])('gives the %s role a deadline of %i ms by default in production', (role, ms) => {
    expect(loadConfig({ ...env, NODE_ENV: 'production', SHADE_API_ROLE: role }).stopGraceMs).toBe(ms)
  })

  it('gives every role 30 seconds outside production, so Ctrl-C in development does not wait for an upload', () => {
    for (const role of ['admin', 'all', 'public', 'worker']) {
      expect(loadConfig({ ...env, SHADE_API_ROLE: role }).stopGraceMs, role).toBe(30_000)
      expect(loadConfig({ ...env, NODE_ENV: 'development', SHADE_API_ROLE: role }).stopGraceMs, role).toBe(30_000)
    }
  })

  it('takes SHADE_STOP_GRACE_MS for any role', () => {
    expect(loadConfig({ ...env, NODE_ENV: 'production', SHADE_API_ROLE: 'admin', SHADE_STOP_GRACE_MS: '45000' }).stopGraceMs).toBe(45_000)
    expect(loadConfig({ ...env, SHADE_API_ROLE: 'public', SHADE_STOP_GRACE_MS: '60000' }).stopGraceMs).toBe(60_000)
  })

  it('drains for 3 seconds in production and not at all elsewhere, unless SHADE_DRAIN_DELAY_MS says', () => {
    expect(loadConfig({ ...env, NODE_ENV: 'production' }).drainDelayMs).toBe(3000)
    expect(loadConfig({ ...env, NODE_ENV: 'development' }).drainDelayMs).toBe(0)
    expect(loadConfig(env).drainDelayMs).toBe(0)
    expect(loadConfig({ ...env, NODE_ENV: 'production', SHADE_DRAIN_DELAY_MS: '0' }).drainDelayMs).toBe(0)
    expect(loadConfig({ ...env, SHADE_DRAIN_DELAY_MS: '5000' }).drainDelayMs).toBe(5000)
  })

  it('has the API port listen at once unless SHADE_HEALTH_PORT gives the health checks a port of their own', () => {
    expect(loadConfig(env).healthPort).toBeNull()
    expect(loadConfig({ ...env, SHADE_HEALTH_PORT: '4001' }).healthPort).toBe(4001)
    expect(loadConfig({ ...env, SHADE_HEALTH_PORT: '' }).healthPort).toBeNull()
  })

  it('refuses a health port that is not a port, or is the API port or the metrics port', () => {
    for (const bad of ['0', '65536', 'x', '40.1']) expect(refusal({ ...env, SHADE_HEALTH_PORT: bad })[0], bad).toMatch(/^\[config\] SHADE_HEALTH_PORT: /)
    expect(refusal({ ...env, SHADE_HEALTH_PORT: '4000' })[0]).toMatch(/must not be the same as PORT/)
    expect(refusal({ ...env, PORT: '4100', SHADE_HEALTH_PORT: '4001', SHADE_METRICS_PORT: '4001', SHADE_METRICS_TOKEN: 'x'.repeat(32) })[0]).toMatch(/must not be the same as SHADE_METRICS_PORT/)
  })

  it('refuses a drain delay that is negative, above a minute or not a whole number', () => {
    for (const bad of ['-1', '60001', '1.5', 'soon']) {
      expect(refusal({ ...env, SHADE_DRAIN_DELAY_MS: bad })[0], bad).toMatch(/^\[config\] SHADE_DRAIN_DELAY_MS: /)
    }
  })
})

describe('the metrics endpoint\'s settings (decision 0018 point 11.4)', () => {
  const redis = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379' }

  it('is off without a port, whatever else is set', () => {
    expect(loadConfig(redis).metrics).toBeNull()
    expect(loadConfig({ ...redis, SHADE_METRICS_PORT: '' }).metrics).toBeNull()
  })

  it('refuses a port without a token, with a short token, with a token without a port, and a port that is not one', () => {
    expect(refusal({ ...redis, SHADE_METRICS_PORT: '9464' })[0]).toContain('[config] SHADE_METRICS_TOKEN: SHADE_METRICS_TOKEN is required with SHADE_METRICS_PORT')
    expect(refusal({ ...redis, SHADE_METRICS_PORT: '9464', SHADE_METRICS_TOKEN: 'short' })[0]).toContain('at least 32 characters')
    expect(refusal({ ...redis, SHADE_METRICS_TOKEN: 'm'.repeat(40) })[0]).toContain('without SHADE_METRICS_PORT')
    expect(refusal({ ...redis, SHADE_METRICS_PORT: 'abc', SHADE_METRICS_TOKEN: 'm'.repeat(40) })[0]).toContain('SHADE_METRICS_PORT')
    expect(refusal({ ...redis, SHADE_METRICS_PORT: '70000', SHADE_METRICS_TOKEN: 'm'.repeat(40) })[0]).toContain('1 to 65535')
    expect(refusal({ ...redis, PORT: '4000', SHADE_METRICS_PORT: '4000', SHADE_METRICS_TOKEN: 'm'.repeat(40) })[0]).toContain('same as PORT')
  })

  it('reads the port and the token', () => {
    expect(loadConfig({ ...redis, SHADE_METRICS_PORT: '9464', SHADE_METRICS_TOKEN: 'm'.repeat(40) }).metrics).toEqual({ port: 9464, token: 'm'.repeat(40) })
  })
})

describe('error reporting settings (decision 0018 point 11.5)', () => {
  const redis = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379' }
  const dsn = 'https://0123456789abcdef0123456789abcdef@errors.example.org/7'

  it('is off by default: no DSN, server errors only, no environment', () => {
    expect(loadConfig(redis).errorReporting).toEqual({ dsn: null, site: false, environment: null })
  })

  it('reads the DSN, the site setting and the environment', () => {
    expect(loadConfig({ ...redis, SHADE_ERROR_REPORTING_DSN: dsn, SHADE_ERROR_REPORTING_SITE: 'true', SHADE_ERROR_REPORTING_ENVIRONMENT: 'production' }).errorReporting).toEqual({
      dsn: { key: '0123456789abcdef0123456789abcdef', origin: 'https://errors.example.org', project: '7', envelopeUrl: 'https://errors.example.org/api/7/envelope/' },
      site: true,
      environment: 'production'
    })
    expect(loadConfig({ ...redis, SHADE_ERROR_REPORTING_DSN: 'https://abcdefgh@errors.example.org:8443/glitch/12' }).errorReporting.dsn?.envelopeUrl).toBe('https://errors.example.org:8443/glitch/api/12/envelope/')
  })

  it('refuses a DSN that is not one, without printing its key, and takes http for this machine', () => {
    for (const bad of ['errors.example.org', 'http://abcdefgh@errors.example.org/7', 'https://errors.example.org/7', 'https://abcdefgh:secretsecret@errors.example.org/7', 'https://abcdefgh@errors.example.org/project', 'https://abcdefgh@errors.example.org/', 'https://abcdefgh@errors.example.org/7?x=1']) {
      const lines = refusal({ ...redis, SHADE_ERROR_REPORTING_DSN: bad })
      expect(lines[0], bad).toContain('SHADE_ERROR_REPORTING_DSN is not a Sentry DSN')
      expect(lines.join('\n')).not.toContain('secretsecret')
    }
    expect(loadConfig({ ...redis, SHADE_ERROR_REPORTING_DSN: 'http://abcdefgh@localhost:8000/1' }).errorReporting.dsn?.envelopeUrl).toBe('http://localhost:8000/api/1/envelope/')
  })

  it('refuses an environment with odd characters', () => {
    expect(refusal({ ...redis, SHADE_ERROR_REPORTING_ENVIRONMENT: 'pro duction' })[0]).toContain('SHADE_ERROR_REPORTING_ENVIRONMENT')
  })
})

describe('usage limits (decision 0004 point 15)', () => {
  const redis = { REDIS_URL: 'redis://:secret@redis:6379' }

  it('reads each limit from the environment only, empty or missing for none', () => {
    expect(loadConfig({ ...BASE, ...redis }).limits).toEqual({})
    expect(loadConfig({
      ...BASE,
      ...redis,
      SHADE_LIMIT_STORAGE_MB: '2048',
      SHADE_LIMIT_DATABASE_MB: '',
      SHADE_LIMIT_ENTRIES: '5000',
      SHADE_LIMIT_TEAM_MEMBERS: '3',
      SHADE_LIMIT_ACCOUNTS: '100',
      SHADE_LIMIT_EMAILS_PER_DAY: '200',
      SHADE_LIMIT_QUEUED_JOBS: '1000',
      SHADE_LIMIT_API_REQUESTS_PER_MONTH: '1000000'
    }).limits).toEqual({ 'storage': 2048, 'entries': 5000, 'team-members': 3, 'accounts': 100, 'emails-per-day': 200, 'queued-jobs': 1000, 'api-requests': 1000000 })
  })

  it('refuses a limit that is not a whole number from 1', () => {
    for (const value of ['0', '-5', '1.5', 'many']) {
      expect(refusal({ ...BASE, ...redis, SHADE_LIMIT_ENTRIES: value }).join('\n'), value).toContain('SHADE_LIMIT_ENTRIES')
    }
  })
})

describe('rotating APP_SECRET (decision 0007 point 12)', () => {
  const redis = { REDIS_URL: 'redis://:secret@redis:6379' }

  it('reads the previous secrets, newest first, for reading only; none by default', () => {
    expect(loadConfig({ ...BASE, ...redis }).APP_SECRET_PREVIOUS).toEqual([])
    expect(loadConfig({ ...BASE, ...redis, APP_SECRET_PREVIOUS: '' }).APP_SECRET_PREVIOUS).toEqual([])
    expect(loadConfig({ ...BASE, ...redis, APP_SECRET_PREVIOUS: ` ${'y'.repeat(32)} , ${'z'.repeat(40)}` }).APP_SECRET_PREVIOUS).toEqual(['y'.repeat(32), 'z'.repeat(40)])
  })

  it('refuses a previous secret that is too short or is APP_SECRET itself, without repeating it', () => {
    for (const value of ['short', `${'y'.repeat(32)},short`, 'x'.repeat(32)]) {
      const said = refusal({ ...BASE, ...redis, APP_SECRET_PREVIOUS: value }).join('\n')
      expect(said, value).toContain('APP_SECRET_PREVIOUS')
      expect(said).not.toContain(value)
    }
  })
})

describe('media in a bucket (STORAGE_DRIVER s3)', () => {
  const S3 = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379', STORAGE_DRIVER: 's3', STORAGE_S3_BUCKET: 'voorbeeld-media', STORAGE_S3_ACCESS_KEY_ID: 'id', STORAGE_S3_SECRET_ACCESS_KEY: 'secret', STORAGE_PUBLIC_BASE_URL: 'https://media.example.org' }

  it('refuses an endpoint that ends in the bucket, as R2 shows its S3 address: the bucket would be named twice', () => {
    const message = '[config] STORAGE_S3_ENDPOINT: STORAGE_S3_ENDPOINT ends in the bucket that STORAGE_S3_BUCKET names: remove /voorbeeld-media from the endpoint'
    expect(refusal({ ...S3, STORAGE_S3_ENDPOINT: 'https://0123abcd.r2.cloudflarestorage.com/voorbeeld-media' })).toEqual([message])
    expect(loadConfig({ ...S3, STORAGE_S3_ENDPOINT: 'https://0123abcd.r2.cloudflarestorage.com' }).STORAGE_S3_ENDPOINT).toBe('https://0123abcd.r2.cloudflarestorage.com')
  })
})

describe('an empty value is unset, so a variable\'s default applies', () => {
  const SET = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379' }

  // A Coolify deployment sets every `${NAME:-default}` of the compose file to '' until someone fills it in.
  it('gives a variable with a default its default when it is empty', () => {
    const config = loadConfig({ ...SET, PORT: '', HOST: '', KEEP_ALIVE_TIMEOUT_MS: '', SHADE_API_ROLE: '', REDIS_PREFIX: '', SHADE_BACKUP_CRON: '', SHADE_BACKUP_PG_DUMP: '', OTEL_SERVICE_NAME: '', QUEUE_RETRY_WAIT_MS: '', SHADE_BACKUP_BEFORE_MIGRATE: '' })
    expect(config.PORT).toBe(4000)
    expect(config.HOST).toBe('0.0.0.0')
    expect(config.KEEP_ALIVE_TIMEOUT_MS).toBe(125_000)
    expect(config.SHADE_API_ROLE).toBe('all')
    expect(config.REDIS_PREFIX).toBe('shade:')
    expect(config.SHADE_BACKUP_CRON).toBe('0 3 * * *')
    expect(config.SHADE_BACKUP_PG_DUMP).toBe('pg_dump')
    expect(config.OTEL_SERVICE_NAME).toBe('shade')
    expect(config.QUEUE_RETRY_WAIT_MS).toBeUndefined()
    // A switch takes its default too, not off: an empty SHADE_BACKUP_BEFORE_MIGRATE still backs up before migrating.
    expect(config.SHADE_BACKUP_BEFORE_MIGRATE).toBe(true)
  })

  it('still refuses a required variable that is empty', () => {
    expect(refusal({ ...SET, DATABASE_URL: '' })).toEqual(['[config] DATABASE_URL: DATABASE_URL is required'])
    expect(refusal({ ...SET, APP_SECRET: '' })[0]).toContain('[config] APP_SECRET:')
    expect(refusal({ ...SET, REDIS_URL: '' })).toEqual([`[config] REDIS_URL: ${REDIS_URL_MISSING}`])
  })

  it('keeps a value that is set', () => {
    const config = loadConfig({ ...SET, PORT: '8080', HOST: '127.0.0.1', SHADE_API_ROLE: 'admin', REDIS_PREFIX: 'test:' })
    expect(config.PORT).toBe(8080)
    expect(config.HOST).toBe('127.0.0.1')
    expect(config.SHADE_API_ROLE).toBe('admin')
    expect(config.REDIS_PREFIX).toBe('test:')
  })

  it('gives the console\'s own readers the default too', () => {
    const paths = readReleasePaths({ MIGRATIONS_DIR: '', OPERATOR_STEPS_FILE: '' })
    expect(paths).toEqual(readReleasePaths({}))
  })
})

describe('the API\'s address in production', () => {
  const env = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379' }

  it('refuses to start without SHADE_API_URL, empty or unset, rather than serve links for localhost', () => {
    for (const value of [{}, { SHADE_API_URL: '' }]) {
      const problems = refusal({ ...env, NODE_ENV: 'production', ...value })
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain('SHADE_API_URL: not set')
      expect(problems[0]).toContain('give the router service a domain')
    }
    expect(loadConfig({ ...env, NODE_ENV: 'production', SHADE_API_URL: 'https://admin.example.com' }).apiUrl).toBe('https://admin.example.com')
  })

  it('still starts on localhost in development and in tests', () => {
    for (const NODE_ENV of [undefined, 'development', 'test']) expect(loadConfig({ ...env, NODE_ENV }).apiUrl).toBe('http://localhost:3000')
  })
})

describe('the refused start, grouped by family', () => {
  const env = { DATABASE_URL: '', REDIS_URL: 'redis://localhost:6379', APP_SECRET: 'x'.repeat(32), SHADE_LIMIT_ENTRIES: 'ten', SHADE_HEALTH_PORT: 'not-a-port' }

  it('prints a named, actionable list: one summary line, then each family with its variables', () => {
    const log = refusalLog(env).join('\n')
    expect(log.startsWith('[config] SHADE refuses to start: 4 problems in its configuration.\n')).toBe(true)
    expect(log).toContain('[config] database:\n[config]   DATABASE_URL: DATABASE_URL is required')
    expect(log).toContain('[config] redis:\n[config]   REDIS_URL: REDIS_URL needs the password')
    expect(log).toContain('[config] limits:\n[config]   SHADE_LIMIT_ENTRIES: A limit is a whole number from 1, or empty for none')
    expect(log).toContain('[config] other:\n[config]   SHADE_HEALTH_PORT: SHADE_HEALTH_PORT is a port number')
    // The families appear once each, in the order they first appear; the problems keep their order.
    expect(refusalLog(env).filter(line => /^\[config\] [a-z]+:$/.test(line))).toEqual(['[config] other:', '[config] database:', '[config] redis:', '[config] limits:'])
  })

  it('groups an oidc or backup refusal under its family too', () => {
    const oidc = refusalLog({ ...BASE, REDIS_URL: 'redis://:secret@redis:6379', SHADE_OIDC_DOMAINS: 'example.org' }).join('\n')
    expect(oidc).toContain('[config] oidc:\n[config]   SHADE_OIDC_DOMAINS: SHADE_OIDC_DOMAINS is set without an identity provider')
    const backup = refusalLog({ DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', REDIS_URL: 'redis://:secret@redis:6379', APP_SECRET: 'x'.repeat(32), SHADE_BACKUP_URL: 'https://example.org/bucket' }).join('\n')
    expect(backup).toContain('[config] backup:\n[config]   SHADE_BACKUP_URL: SHADE_BACKUP_URL is s3://<bucket> or s3://<bucket>/<prefix>')
  })

  it('groups by the variable each problem names, with urls for the addresses', () => {
    expect(problemFamily('DATABASE_URL: DATABASE_URL is required')).toBe('database')
    expect(problemFamily('REDIS_URL: REDIS_URL is required: ...')).toBe('redis')
    expect(problemFamily('SHADE_API_URL: not set. Set it to the address the API answers on')).toBe('urls')
    expect(problemFamily('SHADE_ACCOUNT_COOKIE_DOMAIN (example.org) must be ...')).toBe('other')
    expect(problemFamily('SHADE_BACKUP_URL: SHADE_BACKUP_URL is s3://<bucket>')).toBe('backup')
    expect(problemFamily('SHADE_OIDC_DOMAINS: ...')).toBe('oidc')
    expect(problemFamily('SHADE_LIMIT_STORAGE_MB: ...')).toBe('limits')
    expect(groupProblems(['REDIS_URL: a', 'DATABASE_URL: b', 'REDIS_PREFIX: c']).map(group => [group.family, group.problems])).toEqual([
      ['redis', ['REDIS_URL: a', 'REDIS_PREFIX: c']],
      ['database', ['DATABASE_URL: b']]
    ])
  })
})

describe('the development-only variables in a release build', () => {
  const env = { ...BASE, REDIS_URL: 'redis://:secret@redis:6379', SHADE_API_URL: 'https://admin.example.com' }

  it('refuses SHADE_DEV_MODULES and SHADE_TEST_ENTITIES when the image marker says release build', () => {
    for (const extra of [{ SHADE_DEV_MODULES: '../dev-module' }, { SHADE_TEST_ENTITIES: 'true' }, { SHADE_DEV_MODULES: '../dev-module', SHADE_TEST_ENTITIES: '1' }]) {
      const read = readConfig({ ...env, ...extra }, { releaseBuild: true })
      expect('problems' in read).toBe(true)
      if ('problems' in read) {
        expect(read.problems).toHaveLength(Object.keys(extra).length)
        for (const name of Object.keys(extra)) expect(read.problems.join(' ')).toContain(`${name} is refused in a release build`)
      }
    }
    // The refusal names what to do instead, and never loads the folders.
    const read = readConfig({ ...env, SHADE_DEV_MODULES: '../dev-module' }, { releaseBuild: true })
    if ('problems' in read) expect(read.problems[0]).toContain('pnpm dev')
  })

  it('keeps them working outside a release build (the repository, the tests), also in production NODE_ENV for test entities', () => {
    expect('config' in readConfig({ ...env, SHADE_TEST_ENTITIES: 'true', NODE_ENV: 'production' })).toBe(true)
    const read = readConfig({ ...env, SHADE_DEV_MODULES: '../dev-module' })
    expect('config' in read).toBe(true)
    if ('config' in read) expect(read.config.devModules).toHaveLength(1)
  })

  it('still refuses SHADE_DEV_MODULES in production outside a release build, as before', () => {
    const read = readConfig({ ...env, SHADE_DEV_MODULES: '../dev-module', NODE_ENV: 'production' })
    expect('problems' in read && read.problems[0]).toContain('SHADE_DEV_MODULES is for development only')
  })

  it('reads no marker when running from the repository', () => {
    expect(isReleaseBuild()).toBe(false)
  })
})
