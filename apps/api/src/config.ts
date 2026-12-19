import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { FLAVOUR_IDS, type FlavourId, type LimitName } from '@shadestack/core/schema'
import { fileURLToPath } from 'node:url'
import { loadReleaseKeys, parseBackupKey, parseCron, parseTrustedKeys, timeZoneProblem, type ReleaseKey, type TeamOidcOptions, type TeamOidcProvider, type TeamOidcProviderId, type TrustedModuleKey } from '@shadestack/core/services'
import { devModuleFolders, devModulesRefusal } from '@shadestack/core/installed'
import * as z from 'zod'
import { withoutBackupSettings } from './backup-target.ts'
import { withoutDatabaseRolesOthersHold } from './instance-secrets.ts'
import { envFiles, servedFolderProblem } from './env-file.ts'
import { securityContacts } from './http/security-txt.ts'

const bool = z.enum(['true', 'false', '1', '0']).transform(value => value === 'true' || value === '1')
/** A usage limit (decision 0004 point 15): a whole number from 1, or empty for none. Said to the operator at start, in English. */
const LIMIT_INVALID = 'A limit is a whole number from 1, or empty for none'
const limit = z.string().default('').transform((value, context) => {
  if (!value.trim()) return null
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) {
    context.addIssue({ code: 'custom', message: LIMIT_INVALID })
    return z.NEVER
  }
  return parsed
})

/** The shortest bearer token the metrics endpoint accepts. */
export const METRICS_TOKEN_MIN = 32

/** Said when REDIS_URL is missing: what it is, and how development gets one. */
export const REDIS_URL_MISSING = 'REDIS_URL is required: every instance has a Redis (decision 0007), e.g. redis://:<password>@redis:6379. '
  + 'In development: docker compose up -d redis, and REDIS_URL=redis://:shade@localhost:6379 in .env (.env.example).'

/** What is wrong with a Redis address, or null: `redis://` or `rediss://`, with a password, and a database number if any. */
export function redisUrlProblem(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'REDIS_URL is not an address: redis://:<password>@<host>:6379'
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') return `REDIS_URL must start with redis:// or rediss://, not ${url.protocol}//`
  if (!url.hostname) return 'REDIS_URL has no host: redis://:<password>@<host>:6379'
  if (!url.password) return 'REDIS_URL needs the password Redis is started with: redis://:<password>@<host>:6379 (decision 0007 point 2)'
  const database = url.pathname.replace(/^\//, '')
  // Not repeated: a password with an unencoded `@` and `/` ends up here.
  if (database && !/^\d+$/.test(database)) return 'REDIS_URL\'s database is a number (redis://…:6379/0)'
  return null
}

/**
 * Whether this process runs from a SHADE image: the image carries a `release-build.json` marker beside the server
 * (apps/api/Dockerfile bakes it in), which no environment variable can add or remove. Running from the repository
 * (`pnpm dev`, the tests) has no marker, and the development-only variables work there. Server only.
 */
export function isReleaseBuild(): boolean {
  for (const url of [new URL('./release-build.json', import.meta.url), new URL('../release-build.json', import.meta.url)]) {
    if (existsSync(fileURLToPath(url))) return true
  }
  return false
}

/** The families a refused start reports its problems under, so the list says where to look. */
export type ProblemFamily = 'database' | 'redis' | 'urls' | 'backup' | 'oidc' | 'limits' | 'other'

/** Which family a variable belongs to, by its name: the families of a refusal's grouped list. */
const FAMILIES: readonly [pattern: RegExp, family: ProblemFamily][] = [
  [/^DATABASE_/, 'database'],
  [/^REDIS_/, 'redis'],
  [/^SHADE_BACKUP_/, 'backup'],
  [/^SHADE_OIDC_/, 'oidc'],
  [/^SHADE_LIMIT_/, 'limits'],
  [/_URLS?$/, 'urls']
]

/** The family a problem belongs to, by the variable its message names first. */
export function problemFamily(problem: string): ProblemFamily {
  const name = /^[A-Z][A-Z0-9_]*/.exec(problem)?.[0] ?? ''
  return FAMILIES.find(([pattern]) => pattern.test(name))?.[1] ?? 'other'
}

/** One family of a refusal's problems, with its lines. */
export interface ProblemGroup {
  family: ProblemFamily
  problems: string[]
}

/** The problems by family, in the order the families first appear: how `loadConfig` prints them. */
export function groupProblems(problems: readonly string[]): ProblemGroup[] {
  const groups: ProblemGroup[] = []
  for (const problem of problems) {
    const family = problemFamily(problem)
    const group = groups.find(each => each.family === family)
    if (group) group.problems.push(problem)
    else groups.push({ family, problems: [problem] })
  }
  return groups
}

/**
 * Every environment variable the API and its console commands read, parsed once at start. Nothing else reads
 * `process.env` for its settings (the sandbox only passes the system's own variables, such as PATH, on to workerd).
 * Documented in .env.example. The site's address is not here: it is the Site URL setting (decision 0016). Where the
 * values come from (the environment, SHADE_ENV_FILE, the development .env): env-file.ts.
 */
const Env = z.object({
  SHADE_ENV_FILE: z.string().default('').describe('A file of `NAME=value` lines read at start, on a self-hosted server (env-file.ts), or several separated by commas, the first winning; read before this is parsed.'),
  SHADE_API_ROLE: z.enum(['admin', 'public', 'worker', 'all']).default('all').describe('The container role (decision 0004 point 3). `admin`: the team, the content and data API, MCP, uploads. `public`: visitor-facing routes, and the content API to read tokens only. `worker`: background work (core\'s and modules\' schedules, queued jobs and modules\' processes) and `/health` only; every split deployment has one, and `admin` never falls back to running it. `all`: everything in one process, for development and for the small profile (`deploy/compose.small.yml`).'),
  SHADE_MAINTENANCE: bool.default(false).describe('Maintenance mode from the environment (decision 0004 point 14.1), for when the database cannot be used (a restore, a broken database): the container skips start-up (no database, no Redis, no plugins), answers the health checks and refuses everything else with 503 until it is started again without it. Wins over the switch in the admin.'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000).describe('Where the API\'s own server listens (src/server.ts).'),
  SHADE_HEALTH_PORT: z.union([z.literal(''), z.string().regex(/^[0-9]{1,5}$/, 'SHADE_HEALTH_PORT is a port number')]).default('').describe('A port that answers `/health` and `/health/live` only, from the start. When set, the API\'s own port (`PORT`) opens only once start-up is done and the container is ready, so a proxy that finds containers by name (the own-server template\'s Caddy) gets a refused connection from a container still starting or migrating, which it retries on another, instead of a 503 (src/server.ts; decision 0004 point 13.4). The image\'s health check reads this port when it is set. Empty (the default): one port that listens at once and answers 503 `starting` until ready, which suits Coolify, development and a proxy that waits for the health check itself. Never routed or published; it must differ from `PORT` and `SHADE_METRICS_PORT`.'),
  HOST: z.string().min(1).default('0.0.0.0').describe('The address the API\'s server listens on: 0.0.0.0 for every interface, 127.0.0.1 for this machine only.'),
  KEEP_ALIVE_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(280_000).default(125_000).describe('How long an idle keep-alive connection stays open, in milliseconds (bootstrap/listen.ts). Longer than the idle timeout of any proxy in front of the API (Traefik 90 s, Caddy 2 min, nginx and AWS\'s load balancer about 60 s), so the proxy always closes first. Node\'s own 5 s made a proxy reuse a connection the API was closing (ECONNRESET). Headers get one second more. At most 280 s: the headers timeout must stay below Node\'s 300 s request timeout.'),
  SHADE_STOP_GRACE_MS: z.coerce.number().int().min(1_000).max(600_000).optional().describe('How long a stopping container (SIGTERM, SIGINT, a restart asked for) waits for requests in flight and background work, counted from when it stops listening, before it gives up and exits with code 1, in milliseconds (bootstrap/shutdown.ts; decision 0004 point 13). Default 120000 (2 minutes, for uploads) on the `admin` and `all` roles when NODE_ENV is production, 30000 otherwise (development, `public`, `worker`). Keep the container\'s stop grace (`stop_grace_period` in deploy/compose.yml: 130 s on admin, 40 s on public and worker) above this plus `SHADE_DRAIN_DELAY_MS`.'),
  SHADE_DRAIN_DELAY_MS: z.coerce.number().int().min(0).max(60_000).optional().describe('How long a stopping container keeps serving after `/health` turned 503, before it stops listening, in milliseconds (bootstrap/shutdown.ts; decision 0004 point 13.4): a proxy that has not seen readiness change yet does not find a kept connection cut. Default 3000 when NODE_ENV is production, 0 otherwise.'),
  SHADE_MIGRATION_WAIT_MS: z.coerce.number().int().min(0).max(3_600_000).default(300_000).describe('How long a container that never migrates (`public`, `worker`, and `admin` without `MIGRATE_ON_START`) waits for the database to hold every migration its image carries before it stops with an error, in milliseconds (bootstrap/start.ts; decision 0004 point 13). While it waits, `/health` says not ready. 0 does not wait.'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required').describe('The Postgres database, as the role SHADE runs as (decision 0007 point 9: `shade_app` in the deployment templates, a role that owns nothing, is no superuser and has no BYPASSRLS; the start refuses any other): postgres://<user>:<password>@<host>:5432/<database>, the password percent-encoded where it has characters a URL cannot hold.'),
  DATABASE_OWNER_URL: z.string().default('').describe('The same database as its owner (`shade` in the deployment templates), which owns every table and alone changes them: core\'s and the modules\' migrations where they run (MIGRATE_ON_START on the admin and all roles, where it is required) and the console\'s migrate and restore. The public and worker roles drop it, whatever their host gives them.'),
  DATABASE_BACKUP_URL: z.string().default('').describe('The same database as the backup role (`shade_backup` in the deployment templates: it reads every row, bypassing row-level security, and writes nothing), for `pg_dump` and the backup\'s snapshot. Required with SHADE_BACKUP_URL on the worker and all roles; the public and admin roles drop it.'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10).describe('How many connections to Postgres this process keeps open at most.'),
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters').describe('Signs sessions and preview tokens. Long, random, stable. Generated on the first start with SHADE_SECRETS_DIR when not set.'),
  SHADE_SECRETS_DIR: z.string().default('').describe('A folder only the instance\'s containers can read (deploy/compose.yml: the `secrets` volumes) where SHADE keeps the secrets it generates on the first start: APP_SECRET, SHADE_BACKUP_KEY, and the passwords of its own Postgres and Redis (SHADE_DB_PASSWORD, SHADE_DB_OWNER_PASSWORD, SHADE_DB_BACKUP_PASSWORD, REDIS_PASSWORD, REHEARSAL_POSTGRES_PASSWORD, POSTGRES_PASSWORD), one file each, named as the variable, in a subfolder by who reads it (app, owner, backup, backup-role, database); each container role loads only its own. A value set in the environment always wins; a connection address without a password takes its generated one. Empty: nothing is generated, and APP_SECRET is required.'),
  APP_SECRET_PREVIOUS: z.string().default('').transform((value, context) => {
    const secrets = value.split(',').map(secret => secret.trim()).filter(Boolean)
    // The secrets are never repeated.
    if (secrets.some(secret => secret.length < 32)) context.addIssue({ code: 'custom', message: 'Each secret in APP_SECRET_PREVIOUS must be at least 32 characters', params: { key: 'api.errors.appSecretPrevious' } })
    return secrets
  }).describe('The APP_SECRETs before the current one, newest first, comma-separated, while it is rotated (decision 0007 point 12): they only open and verify what they sealed and signed; nothing new is sealed or signed with them. Removed once `rotate-secrets` sealed everything again with APP_SECRET.'),
  PASSWORD_HASH_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2).describe('How many passwords this process hashes at once (sign-ins, password changes); the rest wait their turn. Each takes about 128 MiB: without a limit a burst of sign-ins runs out of memory and they fail.'),

  SHADE_API_URL: z.url().default('http://localhost:3000').describe('Where the API answers (decision 0003 point 12): providers\' webhooks, the content API, files, `security.txt`. Without a path; a trailing slash is ignored.'),
  SHADE_ADMIN_URL: z.union([z.url(), z.literal('')]).default('').describe('Where the team opens the admin (decision 0003 point 13). Empty: `SHADE_API_URL`, so one address is enough. On an address of its own (`https://admin.example.com` beside `https://api.example.com`) it must reach these same containers: the admin is served there, and its sign-in, passkeys and the links in the team\'s emails use it; opening the admin at the API\'s address leads there.'),
  SHADE_ACCOUNT_URL: z.union([z.url(), z.literal('')]).default('').describe('Where visitors\' browsers reach `/api/v1/account` (forms, accounts), the same value the site is built with. In the documented deployment that is the site\'s own domain (its Caddy passes `/api/v1/account` on), so visitor email links, and the sign-in cookie they set, land on the site. Empty = SHADE_API_URL.'),
  SHADE_ACCOUNT_COOKIE_DOMAIN: z.string().trim().toLowerCase().default('').describe('The domain the user sign-in cookie is set for instead of the user address\'s host alone: the user address\'s own host (`api.example.org`), so its subdomains get it too, such as the site\'s island route on the instance (`islands.api.example.org`) for a site on a static host; never the site\'s domain, so the host never gets it. Empty: the user address\'s host only.'),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local').describe('Where uploaded media are stored: `local` (a folder; mount it as a volume) or `s3` (an S3-compatible bucket, STORAGE_S3_*).'),
  STORAGE_LOCAL_ROOT: z.string().default('.data/uploads').describe('The local driver\'s folder for uploads, relative to apps/api when running from the source (the image uses /app/data).'),
  STORAGE_PUBLIC_BASE_URL: z.string().default('').describe('Public base URL of stored files. Empty = `${SHADE_API_URL}/uploads`.'),
  STORAGE_S3_BUCKET: z.string().default('').describe('The media bucket, for the s3 driver.'),
  STORAGE_S3_REGION: z.string().default('auto').describe('The bucket\'s region: `auto` for R2, the service\'s region name elsewhere (nl-ams, fsn1, eu-central-1).'),
  STORAGE_S3_ENDPOINT: z.string().default('').describe('The S3 service\'s address for a service other than AWS (Scaleway, Hetzner, R2, RustFS), without the bucket. Empty for AWS.'),
  STORAGE_S3_ACCESS_KEY_ID: z.string().default('').describe('The media bucket\'s access key id, for the s3 driver.'),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().default('').describe('The media bucket\'s secret access key, for the s3 driver.'),
  STORAGE_S3_FORCE_PATH_STYLE: bool.default(false).describe('Addresses the bucket as <endpoint>/<bucket> instead of <bucket>.<endpoint>, for a service that needs it (RustFS, MinIO).'),
  STORAGE_S3_PREFIX: z.string().default('').describe('A folder inside the media bucket that every file is stored under. Empty: the bucket\'s root.'),

  ADMIN_DIST: z.string().default('../admin/.output/public').describe('The admin\'s built files (`nuxt generate`), served by the admin role (decision 0004). The image puts them in /app/admin.'),

  MIGRATE_ON_START: bool.default(false).describe('Whether this container applies core\'s and the modules\' migrations when it starts: true on the admin container only.'),
  MIGRATIONS_DIR: z.string().default('../../shade/kernel/db/migrations').describe('Core\'s migrations: the image puts them in /app/migrations. Only needed when running the built API outside the image.'),
  OPERATOR_STEPS_FILE: z.string().default('../../docs/releases/operator-steps.json').describe('The operator steps of every release, for this image\'s release file (`update-preview`, decision 0004 point 6): the image puts it in /app/releases.'),
  LOCALES_DIR: z.string().default('../../shade/locales').describe('Core\'s texts for visitors, one `<language>.json` per language: the image puts them in /app/locales.'),
  /** Untrusted modules (decision 0011): the V8 heap per module process in MB, and its CPU cap in percent of one core. */
  SANDBOX_MEMORY_MB: z.coerce.number().int().min(16).max(4096).default(128).describe('Untrusted modules (decision 0011): the V8 heap of each module\'s sandbox process, in MB.'),
  SANDBOX_CPU_PERCENT: z.coerce.number().int().min(1).max(400).default(50).describe('Untrusted modules (decision 0011): the CPU an untrusted module may use, in percent of one core, averaged over a minute (Linux only).'),
  SHADE_WORKERD_PATH: z.string().trim().default('').describe('The workerd binary the sandbox starts, at the version SHADE pins (decision 0005 point 5: the native install\'s, patched for the Nix store). Empty: the binary of the installed `workerd` package, as in the image.'),
  SHADE_TRUSTED_MODULE_KEYS: z.string().default('').describe('Keys plugins may be signed with (decision 0011): `name=<Ed25519 public key, base64>`, comma-separated. A server package signed with one is trusted; a sandbox package signed with one installs even while untrusted modules are not allowed. `pnpm --filter @shadestack/api module:keys`.'),
  SHADE_DEV_MODULES: z.string().default('').describe('Development only (decision 0011): plugin folders to load as if installed, comma-separated, relative to the repository (`../modules/<name>` in the workspace). A folder\'s plugin replaces an installed one of the same name.'),
  MODULE_PACKAGES_DIR: z.string().default('.data/module-packages').describe('Where server packages are unpacked at start (decision 0011); emptied every start.'),
  REBUILD_DEBOUNCE_MS: z.coerce.number().int().min(0).default(30_000).describe('How long publishing waits for more changes before it asks the frontends to build, in milliseconds.'),
  REBUILD_MAX_WAIT_MS: z.coerce.number().int().min(0).default(120_000).describe('A steady stream of changes still rebuilds this long after the first one (at least the debounce).'),

  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).default(1024 * 1024).describe('JSON body limit for ordinary requests. Uploads have their own limit (MAX_UPLOAD_BYTES).'),
  SHADE_PROXY_SECRET: z.union([z.string().min(32, 'SHADE_PROXY_SECRET must be at least 32 characters'), z.literal('')]).default('').describe('Shared with a static host\'s proxy in front of the site (Cloudflare Pages\' worker, Netlify\'s Edge Function), at least 32 characters. A request that carries it in `X-Shade-Proxy-Secret` names its visitor in `X-Shade-Client-Ip`, so per-visitor limits (sign-in, forms) count each visitor, not the host\'s address (http/client-ip.ts). Empty: those headers are ignored.'),
  SHADE_TRUST_PROXY_IDS: bool.default(false).describe('The proxy in front of SHADE is the operator\'s own, so an incoming `X-Request-Id` (up to 64 letters, digits, `-` and `_`) is kept as the request\'s id and a trace can run through the proxy (decision 0018 point 11.1). Off: every request gets a new id, so a visitor can\'t choose the id their request is logged under.'),
  SHADE_LOG_FORMAT: z.enum(['json', 'text']).default('json').describe('How log lines are written (decision 0018 point 11.2): `json`, one object per line (default), or `text`, readable lines for development.'),
  /*
   * Traces and logs over OpenTelemetry (decision 0018 point 11.3), off until `OTEL_EXPORTER_OTLP_ENDPOINT` is set: the
   * standard OpenTelemetry names, read here and nowhere else. Set, SHADE sends spans and log lines over OTLP/HTTP
   * (to `<endpoint>/v1/traces` and `<endpoint>/v1/logs`); unset, no OpenTelemetry code is even loaded. The host must be
   * the operator's own or in the EU, and the client must know of it (decision 0017 point 3).
   */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).default('').describe('Where the collector listens, such as `http://otel-collector:4318`.'),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().max(2000).default('').describe('Headers sent with every export, `name=value` pairs separated by commas (a collector\'s token).'),
  OTEL_SERVICE_NAME: z.string().min(1).max(100).default('shade').describe('The service name the signals carry.'),
  /*
   * Metrics (decision 0018 point 11.4): a Prometheus endpoint on a port of its own, off until SHADE_METRICS_PORT is set. Every
   * container role serves it about itself. The port stays inside the network (the deploy template never publishes it) and
   * the token is asked as well.
   */
  SHADE_METRICS_PORT: z.union([z.literal(''), z.string().regex(/^[0-9]{1,5}$/, 'SHADE_METRICS_PORT is a port number')]).default('').describe('The port GET /metrics listens on, beside the API\'s own. Empty: no metrics endpoint.'),
  SHADE_METRICS_TOKEN: z.string().default('').describe('The bearer token Prometheus sends, at least 32 characters; required with the port.'),
  /*
   * Error reporting (decision 0018 point 11.5), off until SHADE_ERROR_REPORTING_DSN is set: each stored error also goes,
   * scrubbed, to a Sentry-compatible endpoint (a self-hosted GlitchTip or Sentry) the operator chose, in the EU or the
   * client's own and known to the client (decision 0017 point 3). A forwarding module, when on, is tried first.
   */
  SHADE_ERROR_REPORTING_DSN: z.string().default('').describe('The endpoint\'s DSN, `https://<key>@<host>/<project>`. Empty: nothing is sent by core.'),
  SHADE_ERROR_REPORTING_SITE: bool.default(false).describe('Also send errors browsers wrote (sites, modules\' admin parts). Default: server errors only.'),
  SHADE_ERROR_REPORTING_ENVIRONMENT: z.string().max(64).regex(/^[A-Za-z0-9._-]*$/, 'SHADE_ERROR_REPORTING_ENVIRONMENT is letters, digits, ".", "_" and "-"').default('').describe('The `environment` the reports carry (`production`, `staging`); empty: none.'),
  SHADE_PROVIDER_URLS: z.string().default('').describe('Where a module\'s outside provider answers instead of its own address (decision 0013 point 3): comma-separated `<plugin>.<provider>=<url>` pairs, such as `shop.mollie=http://localhost:4343/v2` for a local stand-in in tests or a proxy. Read only from the environment, so no admin can set it: the module\'s `fetch` may then call that origin, over http and inside the network too, and only that module may (`providerUrl`). Empty by default.'),
  QUEUE_RETRY_WAIT_MS: z.coerce.number().int().min(1).optional().describe('The first retry\'s wait of every one of core\'s queues, instead of each queue\'s own (a form delivery\'s is a minute). Only changed for tests, so a delivery runs out of its tries in seconds.'),
  SHADE_SECURITY_CONTACT: z.string().max(1000).default('').describe('Where whoever finds a hole in this instance reports it, for `/.well-known/security.txt` (decision 0018): mailto:, https: or tel: addresses (or plain email addresses), comma-separated. Empty: the SHADE project\'s.'),
  SHADE_SMTP_ALLOW_INTERNAL: bool.default(false).describe('Lets the email settings\' SMTP host be an address inside the server\'s own network (a relay of the instance\'s own, a mail catcher in development): off by default, when such a host is refused before SHADE connects (security review S7). Read only from the environment, so no admin can point email inside the network.'),

  REDIS_URL: z.string({ error: REDIS_URL_MISSING }).min(1, REDIS_URL_MISSING).superRefine((value, context) => {
    const problem = value ? redisUrlProblem(value) : null
    if (problem) context.addIssue({ code: 'custom', message: problem })
  }).describe('The instance\'s Redis (decision 0007 point 2), required: `redis://` or `rediss://`, with its password (`redis://:<password>@redis:6379`, a database number after the last `/` if wanted). Start-up also refuses one that does not answer (bootstrap/start.ts).'),
  REDIS_PREFIX: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,62}:$/, 'REDIS_PREFIX is letters, digits, _, . and -, ending in ":" (shade:)').default('shade:').describe('What every Redis key and channel of this instance starts with. An instance has a Redis of its own (decision 0007), so this stays `shade:`; the test servers that share one Redis give each server its own, so their schedules\' leases and messages never meet.'),

  /*
   * The module platform (decisions 0011, 0013).
   */
  SHADE_PACKAGE_APPROVAL: bool.default(false).describe('The admin approval flow for server packages no trusted key signed (decision 0011 point 6): off by default. On, an admin may approve such a package after signing in again with the password and two-factor or a passkey.'),
  SHADE_TEST_ENTITIES: bool.default(false).describe('Test only: register the record entity of core\'s tests (`test-entities.widgets`, with its table made by the test server\'s seed) and its generated routes, so the browser tests can drive the generated admin views. Off in every real instance; never set it there.'),
  SHADE_MODULE_CATALOGUE: z.string().default('').describe('The module catalogue (decision 0011 point 10, amended by RS6c): an https:// address (https://catalogue.shadehq.dev when a flavour is chosen and this names none) or a folder in the image (the mirror), holding the signed `index.json`, the flavours\' signed lists and the packages, read through the outbound guard at fixed paths. Empty: no first-run step; a flavour install still uses the default address.'),
  SHADE_FLAVOUR: z.enum([...FLAVOUR_IDS, '']).default('').describe('The first run\'s flavour, chosen without the screen at the owner\'s first sign-in (batch RS6d): website, shop, bookings or bare, never with sample content. Empty: ask on the first run. An unknown value stops the start with a message. On an instance already set up: nothing.'),
  SHADE_UPDATE_FEED_URL: z.union([z.url({ protocol: /^https$/, error: 'SHADE_UPDATE_FEED_URL must be an https:// address' }), z.literal('')]).default('').describe('The update notice\'s feed (decision 0001 point 10): an https address the operator chooses, read on the admin\'s Settings, Updates. Empty, the default: no notice, and SHADE asks no one about newer versions.'),
  /**
   * Usage limits per instance (decision 0004 point 15): the operator's, read only from the environment so no admin raises their
   * own. Empty means no limit. Storage and the database in megabytes; the others counts; API requests are counted per
   * month and never refused.
   */
  SHADE_LIMIT_STORAGE_MB: limit.describe('A usage limit (decision 0004 point 15): the media storage in MB. Empty: no limit. Read only from the environment, so no admin raises their own.'),
  SHADE_LIMIT_DATABASE_MB: limit.describe('A usage limit: the database\'s size in MB. Empty: no limit.'),
  SHADE_LIMIT_ENTRIES: limit.describe('A usage limit: how many entries the collections hold. Empty: no limit.'),
  SHADE_LIMIT_TEAM_MEMBERS: limit.describe('A usage limit: how many team members. Empty: no limit.'),
  SHADE_LIMIT_ACCOUNTS: limit.describe('A usage limit: how many accounts. Empty: no limit.'),
  SHADE_LIMIT_EMAILS_PER_DAY: limit.describe('A usage limit: how many emails are sent a day. Empty: no limit.'),
  SHADE_LIMIT_QUEUED_JOBS: limit.describe('A usage limit: how many jobs may wait in the queue. Empty: no limit.'),
  SHADE_LIMIT_API_REQUESTS_PER_MONTH: limit.describe('A usage limit: API requests a month, counted and shown, never refused. Empty: no limit.'),
  SHADE_PROCESSES_MEMORY_MB: z.coerce.number().int().min(16).max(16_384).default(192).describe('The sum of processes\' `memoryMb` a worker container may start (decision 0013 point 12).'),

  /*
   * The host of the client's programs (decision 0006 point 2): shade-programs, beside this instance. Both or neither; without
   * them programs can be approved on the Programs screen, never run or called.
   */
  SHADE_PROGRAMS_URL: z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).default('').describe('Where shade-programs\' API answers, on the instance\'s own network: `http://shade-programs:8090`.'),
  SHADE_PROGRAMS_TOKEN: z.union([z.string().min(32, 'SHADE_PROGRAMS_TOKEN must be at least 32 characters'), z.literal('')]).default('').describe('The token shade-programs was started with (its own `SHADE_PROGRAMS_TOKEN`), at least 32 characters.'),

  /*
   * Backups (decision 0007 point 9): off until the operator gives a target. The worker takes one on the cron, encrypts it with
   * SHADE_BACKUP_KEY (not APP_SECRET) and sends it to the bucket: the database, and the local media volume.
   */
  SHADE_BACKUP_URL: z.string().default('').describe('Where backups go: `s3://<bucket>` or `s3://<bucket>/<prefix>`. Empty: no built-in backups, unless `node console/backup-target.mjs set` put a target in SHADE_SECRETS_DIR (backup/backup-target.json), read with the bucket\'s keys where these variables are not set. The public role ignores every SHADE_BACKUP_* variable.'),
  SHADE_BACKUP_KEY: z.string().default('').describe('The key backups are encrypted with: 32 random bytes in base64 (`openssl rand -base64 32`). Generated on the first start with SHADE_SECRETS_DIR when not set, before any backup target is. Keep a copy apart from the server, never in the bucket: without it no backup can be restored.'),
  SHADE_BACKUP_S3_REGION: z.string().default('auto').describe('The backup bucket\'s region, as STORAGE_S3_REGION.'),
  SHADE_BACKUP_S3_ENDPOINT: z.string().default('').describe('The bucket\'s address for a service other than AWS (Scaleway, Hetzner, R2, RustFS).'),
  SHADE_BACKUP_S3_ACCESS_KEY_ID: z.string().default('').describe('The backup bucket\'s access key id. Required with SHADE_BACKUP_URL.'),
  SHADE_BACKUP_S3_SECRET_ACCESS_KEY: z.string().default('').describe('The backup bucket\'s secret access key. Required with SHADE_BACKUP_URL.'),
  SHADE_BACKUP_S3_FORCE_PATH_STYLE: bool.default(false).describe('Addresses the backup bucket path-style, as STORAGE_S3_FORCE_PATH_STYLE.'),
  SHADE_BACKUP_CRON: z.string().default('0 3 * * *').describe('When backups run: a five-field cron expression, in the site\'s time zone unless SHADE_BACKUP_TIME_ZONE says one.'),
  SHADE_BACKUP_TIME_ZONE: z.string().default('').describe('The time zone SHADE_BACKUP_CRON is read in (Europe/Amsterdam). Empty: the site\'s time zone.'),
  /** How many backups are kept: the newest of each of the last days, weeks and months. */
  SHADE_BACKUP_KEEP_DAILY: z.coerce.number().int().min(1).max(366).default(7).describe('How many daily backups are kept: the newest of each of the last days.'),
  SHADE_BACKUP_KEEP_WEEKLY: z.coerce.number().int().min(0).max(104).default(4).describe('How many weekly backups are kept: the newest of each of the last weeks.'),
  SHADE_BACKUP_KEEP_MONTHLY: z.coerce.number().int().min(0).max(120).default(6).describe('How many monthly backups are kept: the newest of each of the last months.'),
  SHADE_BACKUP_PG_DUMP: z.string().min(1).default('pg_dump').describe('The `pg_dump` program (the image has the client matching the database\'s version).'),
  SHADE_BACKUP_PG_RESTORE: z.string().min(1).default('pg_restore').describe('The `pg_restore` program, for the restore command and the rehearsal.'),
  SHADE_BACKUP_REHEARSAL_DATABASE_URL: z.string().default('').describe('An empty database of its own, on the same Postgres server or another, where the worker restores the latest backup every week to check it (decision 0007 point 9.7), and empties it again. Never the instance\'s own database. The deployment template has a small Postgres for it and always sets this; without SHADE_BACKUP_URL it is ignored.'),
  SHADE_BACKUP_BEFORE_MIGRATE: bool.default(true).describe('Whether the admin container takes a backup before it applies a new image\'s migrations (decision 0007 point 9.5).'),

  /*
   * Team sign-in through the client's identity providers (decision 0009 point 10): the operator's only, never the
   * database's, so an admin cannot change who may sign in. A provider is on when its client id is set.
   */
  /** Microsoft Entra ID: the client's tenant (a GUID, never `common` or `organizations`), its app's client id and secret. */
  SHADE_OIDC_MICROSOFT_TENANT_ID: z.string().default('').describe('Team sign-in with Microsoft Entra ID: the client\'s tenant, a GUID (never `common` or `organizations`).'),
  SHADE_OIDC_MICROSOFT_CLIENT_ID: z.string().default('').describe('Team sign-in with Microsoft Entra ID: the app\'s client id. Set, the provider is on.'),
  SHADE_OIDC_MICROSOFT_CLIENT_SECRET: z.string().default('').describe('Team sign-in with Microsoft Entra ID: the app\'s client secret.'),
  /** Google Workspace: the OAuth client's id and secret. */
  SHADE_OIDC_GOOGLE_CLIENT_ID: z.string().default('').describe('Team sign-in with Google Workspace: the OAuth client\'s id. Set, the provider is on.'),
  SHADE_OIDC_GOOGLE_CLIENT_SECRET: z.string().default('').describe('Team sign-in with Google Workspace: the OAuth client\'s secret.'),
  /** Keycloak: the realm's issuer (`https://<host>/realms/<realm>`), the client's id and secret. */
  SHADE_OIDC_KEYCLOAK_ISSUER: z.string().default('').describe('Team sign-in with Keycloak: the realm\'s issuer, https://<host>/realms/<realm>.'),
  SHADE_OIDC_KEYCLOAK_CLIENT_ID: z.string().default('').describe('Team sign-in with Keycloak: the client\'s id. Set, the provider is on.'),
  SHADE_OIDC_KEYCLOAK_CLIENT_SECRET: z.string().default('').describe('Team sign-in with Keycloak: the client\'s secret.'),
  SHADE_OIDC_DOMAINS: z.string().default('').describe('The email domains a provider\'s address must be in, separated by commas. Required with a provider.'),
  SHADE_OIDC_REQUIRED: bool.default(false).describe('Team members other than admins sign in only through a provider (no password, reset link or passkey).')
}).superRefine((value, context) => {
  if (value.APP_SECRET_PREVIOUS.includes(value.APP_SECRET)) {
    context.addIssue({ code: 'custom', path: ['APP_SECRET_PREVIOUS'], message: 'APP_SECRET_PREVIOUS holds APP_SECRET itself: list only the secrets before it', params: { key: 'api.errors.appSecretPreviousCurrent' } })
  }
  if (!value.SHADE_PROGRAMS_URL !== !value.SHADE_PROGRAMS_TOKEN) {
    context.addIssue({ code: 'custom', path: [value.SHADE_PROGRAMS_URL ? 'SHADE_PROGRAMS_TOKEN' : 'SHADE_PROGRAMS_URL'], message: 'SHADE_PROGRAMS_URL and SHADE_PROGRAMS_TOKEN go together: set both to run services, or neither', params: { key: 'api.errors.hostUrlAndToken' } })
  }
  // The owner's and the backup role's addresses (decision 0007 point 9): the same database as DATABASE_URL, where the role needs them.
  for (const name of ['DATABASE_OWNER_URL', 'DATABASE_BACKUP_URL'] as const) {
    if (value[name] && placeOf(value[name]) !== placeOf(value.DATABASE_URL)) {
      context.addIssue({ code: 'custom', path: [name], message: `${name} must name the same database as DATABASE_URL (host, port and database), as another role` })
    }
  }
  const migrates = value.MIGRATE_ON_START && (value.SHADE_API_ROLE === 'admin' || value.SHADE_API_ROLE === 'all')
  if (migrates && !value.DATABASE_OWNER_URL) {
    context.addIssue({ code: 'custom', path: ['DATABASE_OWNER_URL'], message: 'DATABASE_OWNER_URL is required with MIGRATE_ON_START: the migrations run as the database\'s owner, never as DATABASE_URL\'s role', params: { key: 'api.errors.databaseOwnerUrl' } })
  }
  if (value.SHADE_BACKUP_URL && (value.SHADE_API_ROLE === 'worker' || value.SHADE_API_ROLE === 'all') && !value.DATABASE_BACKUP_URL) {
    context.addIssue({ code: 'custom', path: ['DATABASE_BACKUP_URL'], message: 'DATABASE_BACKUP_URL is required with SHADE_BACKUP_URL: backups read the database as the backup role', params: { key: 'api.errors.databaseBackupUrl' } })
  }
  if (value.SHADE_BACKUP_URL) {
    if (!/^s3:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9](\/[^\s?#]*)?$/.test(value.SHADE_BACKUP_URL)) {
      context.addIssue({ code: 'custom', path: ['SHADE_BACKUP_URL'], message: 'SHADE_BACKUP_URL is s3://<bucket> or s3://<bucket>/<prefix>', params: { key: 'api.errors.backupUrl' } })
    }
    try {
      parseBackupKey(value.SHADE_BACKUP_KEY)
    } catch {
      // The key is never repeated.
      context.addIssue({ code: 'custom', path: ['SHADE_BACKUP_KEY'], message: 'SHADE_BACKUP_KEY is required with SHADE_BACKUP_URL: 32 random bytes in base64 (openssl rand -base64 32)', params: { key: 'api.errors.backupKey' } })
    }
    for (const name of ['SHADE_BACKUP_S3_ACCESS_KEY_ID', 'SHADE_BACKUP_S3_SECRET_ACCESS_KEY'] as const) {
      if (!value[name]) context.addIssue({ code: 'custom', path: [name], message: `${name} is required with SHADE_BACKUP_URL` })
    }
    const backupBucket = value.SHADE_BACKUP_URL.slice('s3://'.length).split('/')[0] ?? ''
    if (endpointEndsInBucket(value.SHADE_BACKUP_S3_ENDPOINT, backupBucket)) {
      context.addIssue({ code: 'custom', path: ['SHADE_BACKUP_S3_ENDPOINT'], message: `SHADE_BACKUP_S3_ENDPOINT ends in the bucket that SHADE_BACKUP_URL names: remove /${backupBucket} from the endpoint` })
    }
    try {
      parseCron(value.SHADE_BACKUP_CRON)
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['SHADE_BACKUP_CRON'], message: `SHADE_BACKUP_CRON: ${(error as Error).message}` })
    }
    const zone = value.SHADE_BACKUP_TIME_ZONE ? timeZoneProblem(value.SHADE_BACKUP_TIME_ZONE) : null
    if (zone) context.addIssue({ code: 'custom', path: ['SHADE_BACKUP_TIME_ZONE'], message: `SHADE_BACKUP_TIME_ZONE: ${zone}` })
    if (value.SHADE_BACKUP_REHEARSAL_DATABASE_URL) {
      const problem = rehearsalDatabaseProblem(value.SHADE_BACKUP_REHEARSAL_DATABASE_URL, value.DATABASE_URL)
      if (problem) context.addIssue({ code: 'custom', path: ['SHADE_BACKUP_REHEARSAL_DATABASE_URL'], message: problem })
    }
  }
  if (value.SHADE_HEALTH_PORT) {
    const port = Number(value.SHADE_HEALTH_PORT)
    if (port < 1 || port > 65535) context.addIssue({ code: 'custom', path: ['SHADE_HEALTH_PORT'], message: 'SHADE_HEALTH_PORT is a port number from 1 to 65535', params: { key: 'api.errors.healthPort' } })
    else if (port === value.PORT) context.addIssue({ code: 'custom', path: ['SHADE_HEALTH_PORT'], message: 'SHADE_HEALTH_PORT must not be the same as PORT: the API port opens only when ready, the health port from the start', params: { key: 'api.errors.healthPortClash' } })
    else if (port === Number(value.SHADE_METRICS_PORT)) context.addIssue({ code: 'custom', path: ['SHADE_HEALTH_PORT'], message: 'SHADE_HEALTH_PORT must not be the same as SHADE_METRICS_PORT', params: { key: 'api.errors.healthPortMetricsClash' } })
  }
  if (value.SHADE_METRICS_PORT) {
    const port = Number(value.SHADE_METRICS_PORT)
    if (port < 1 || port > 65535) context.addIssue({ code: 'custom', path: ['SHADE_METRICS_PORT'], message: 'SHADE_METRICS_PORT is a port number from 1 to 65535', params: { key: 'api.errors.metricsPort' } })
    else if (port === value.PORT) context.addIssue({ code: 'custom', path: ['SHADE_METRICS_PORT'], message: 'SHADE_METRICS_PORT must not be the same as PORT: the metrics have a port of their own', params: { key: 'api.errors.metricsPortClash' } })
    if (value.SHADE_METRICS_TOKEN.length < METRICS_TOKEN_MIN) {
      context.addIssue({ code: 'custom', path: ['SHADE_METRICS_TOKEN'], message: `SHADE_METRICS_TOKEN is required with SHADE_METRICS_PORT and must be at least ${METRICS_TOKEN_MIN} characters (openssl rand -hex 32)` })
    }
  } else if (value.SHADE_METRICS_TOKEN) {
    context.addIssue({ code: 'custom', path: ['SHADE_METRICS_TOKEN'], message: 'SHADE_METRICS_TOKEN is set without SHADE_METRICS_PORT: set the port to serve the metrics, or leave the token out', params: { key: 'api.errors.metricsTokenUnused' } })
  }
  if (value.SHADE_ERROR_REPORTING_DSN && !parseSentryDsn(value.SHADE_ERROR_REPORTING_DSN)) {
    // The DSN holds a key: the message never repeats it.
    context.addIssue({ code: 'custom', path: ['SHADE_ERROR_REPORTING_DSN'], message: 'SHADE_ERROR_REPORTING_DSN is not a Sentry DSN: it looks like https://<key>@<host>/<project>', params: { key: 'api.errors.errorReportingDsn' } })
  }
  if (providerUrls(value.SHADE_PROVIDER_URLS) === null) {
    context.addIssue({ code: 'custom', path: ['SHADE_PROVIDER_URLS'], message: 'SHADE_PROVIDER_URLS is plugin.provider=address pairs separated by commas, each an http or https address without a user or password, such as shop.mollie=http://localhost:4343/v2', params: { key: 'api.errors.providerUrls' } })
  }
  if (otlpHeaders(value.OTEL_EXPORTER_OTLP_HEADERS) === null) {
    context.addIssue({ code: 'custom', path: ['OTEL_EXPORTER_OTLP_HEADERS'], message: 'OTEL_EXPORTER_OTLP_HEADERS is name=value pairs separated by commas, such as authorization=Bearer%20abc', params: { key: 'api.errors.otlpHeaders' } })
  }
  try {
    securityContacts(value.SHADE_SECURITY_CONTACT)
  } catch (error) {
    context.addIssue({ code: 'custom', path: ['SHADE_SECURITY_CONTACT'], message: (error as Error).message })
  }
  for (const issue of oidcProblems(value)) context.addIssue({ code: 'custom', path: [issue.name], message: issue.message, ...(issue.key ? { params: { key: issue.key } } : {}) })
  // S3 needs its bucket, keys and the bucket's public URL (`/uploads` only serves local files): refused at start, not at the first upload.
  if (value.STORAGE_DRIVER !== 's3') return
  for (const name of ['STORAGE_S3_BUCKET', 'STORAGE_S3_ACCESS_KEY_ID', 'STORAGE_S3_SECRET_ACCESS_KEY', 'STORAGE_PUBLIC_BASE_URL'] as const) {
    if (!value[name]) context.addIssue({ code: 'custom', path: [name], message: `${name} is required when STORAGE_DRIVER is s3` })
  }
  if (endpointEndsInBucket(value.STORAGE_S3_ENDPOINT, value.STORAGE_S3_BUCKET)) {
    context.addIssue({ code: 'custom', path: ['STORAGE_S3_ENDPOINT'], message: `STORAGE_S3_ENDPOINT ends in the bucket that STORAGE_S3_BUCKET names: remove /${value.STORAGE_S3_BUCKET} from the endpoint` })
  }
})

/**
 * Whether an S3 endpoint's path ends in the bucket, as the address R2 shows for a bucket does. The bucket is added to
 * the endpoint on every request, so it would be named twice and every object answer `404 NoSuchKey`.
 */
function endpointEndsInBucket(endpoint: string, bucket: string): boolean {
  if (!endpoint || !bucket) return false
  let path: string
  try {
    path = new URL(endpoint).pathname
  } catch {
    return false
  }
  return path.replace(/\/+$/, '').split('/').at(-1) === bucket
}

export type Env = z.infer<typeof Env>

/** The variables with a default (or none needed): the ones an empty value leaves unset. */
const HAS_DEFAULT: ReadonlySet<string> = new Set(Object.entries(Env.shape).filter(([, schema]) => schema.safeParse(undefined).success).map(([name]) => name))

/**
 * `env` with every empty value of a variable that has a default left out, so its default applies: an empty value is
 * unset. A deployment tool can blank every `${NAME:-default}` of a compose file (Coolify does), and the API should
 * start on the defaults then. A required variable that is empty is still refused.
 */
export function unsetEmpty(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name, value]) => !(value === '' && HAS_DEFAULT.has(name))))
}

/** The names of every variable the API reads. */
export const ENV_NAMES: readonly string[] = Object.keys(Env.shape)

/** A variable whose name says its value is a secret. The doctor hides such values in what it prints. */
export const SECRET_ENV_NAME = /SECRET|KEY|TOKEN|PASSWORD|DSN|HEADERS/

/** A variable the API reads, as the console's `env` lists it: never its value. */
export interface EnvVariable {
  name: string
  description: string
  /** Its value is, or holds, a secret: by its name, or a database or Redis address, which holds a password. */
  secret: boolean
  /** The API refuses to start without it. Some others are required only with another set (`SHADE_BACKUP_KEY` with `SHADE_BACKUP_URL`). */
  required: boolean
}

/** Settings with a default that `readConfig` still refuses to start without in production (`env` reports them as required). */
const REQUIRED_IN_PRODUCTION = new Set(['SHADE_API_URL'])

/** Every variable the API reads, in the order config.ts declares them. */
export function envVariables(): EnvVariable[] {
  return Object.entries(Env.shape).map(([name, schema]) => ({
    name,
    description: schema.description ?? '',
    secret: SECRET_ENV_NAME.test(name) || /(DATABASE|REDIS)_URL$/.test(name),
    required: !schema.safeParse(undefined).success || REQUIRED_IN_PRODUCTION.has(name)
  }))
}

/** `SHADE_BACKUP_*` as the worker uses them. */
export interface BackupConfig {
  bucket: string
  /** The key prefix inside the bucket, without slashes at the ends ('' for none). */
  prefix: string
  region: string
  endpoint: string | undefined
  accessKeyId: string
  secretAccessKey: string
  forcePathStyle: boolean
  /** The 32 bytes of `SHADE_BACKUP_KEY`. */
  key: Buffer
  cron: string
  timeZone: string | undefined
  keep: { daily: number, weekly: number, monthly: number }
  pgDump: string
  pgRestore: string
  /** The scratch database for restore rehearsals, or undefined: none runs. */
  rehearsalDatabaseUrl: string | undefined
  beforeMigrate: boolean
}

export interface Config extends Env {
  /** The operator's usage limits (decision 0004 point 15), by name; a missing one has no limit. */
  limits: Partial<Record<LimitName, number>>
  /** Whether this process serves the admin routes. */
  serveAdmin: boolean
  /** Whether this process serves the visitor-facing routes. */
  servePublic: boolean
  /**
   * Whether this process runs background work: schedules, queued jobs and modules' processes, and writes the worker's
   * heartbeat. The `worker` and `all` container roles (decision 0004 point 3); never `admin` or
   * `public`, with no fallback.
   */
  runsBackground: boolean
  /** Whether this process serves only `/health` (the `worker` container role). */
  healthOnly: boolean
  /**
   * `SHADE_PACKAGE_APPROVAL`: the admin approval flow is on (decision 0011 point 6). Read only from the environment, never
   * from the database, so an admin session can't switch it on. Off: no `/api/packages/approvals` routes, and approved
   * packages are left out at start (reason `approval`).
   */
  moduleApprovals: boolean
  /**
   * `SHADE_TEST_ENTITIES`: register the record entity of core's tests (`test-entities.widgets`) with its generated
   * routes, for the browser tests' servers only. Read only from the environment; off in every real instance.
   */
  testEntities: boolean
  /** `SHADE_MODULE_CATALOGUE`: the module catalogue's address or folder (the mirror), or null when it isn't set (decision 0011 point 10, amended by RS6c: a flavour install then uses the default address). */
  moduleCatalogue: string | null
  /** `SHADE_FLAVOUR`: the first run's flavour chosen without the screen at the owner's first sign-in (batch RS6d), or null when blank ("ask"). Checked against the flavour ids at start. */
  flavour: FlavourId | null
  /** `SHADE_UPDATE_FEED_URL`: the update notice's feed, or null when the operator chose none (the default). */
  updateFeedUrl: string | null
  /** Where visitors reach `/api/v1/account`, without trailing slash: SHADE_ACCOUNT_URL, else SHADE_API_URL. */
  accountUrl: string
  /** `SHADE_ACCOUNT_COOKIE_DOMAIN`: the parent domain of the user cookie, or undefined for the user address's host only. */
  accountCookieDomain: string | undefined
  /** `SHADE_API_URL`, without trailing slash. */
  apiUrl: string
  /** `SHADE_ADMIN_URL`, else `SHADE_API_URL`, without trailing slash. */
  adminUrl: string
  /** `SHADE_TRUSTED_MODULE_KEYS`, parsed (decision 0011). */
  trustedModuleKeys: TrustedModuleKey[]
  /** The release keys of the image (`release-keys.json`, read at start, never from the environment; decision 0019 point 6.1). */
  releaseKeys: readonly ReleaseKey[]
  /** `SHADE_PROVIDER_URLS`, parsed: a module's provider at another address, by `<module>.<provider>`. */
  providerUrls: Record<string, string>
  /** `SHADE_DEV_MODULES`, as absolute folders; empty in production (refused there). */
  devModules: string[]
  /**
   * Whether a restart an admin asks for (server packages, decision 0011) stops this process, for the
   * container's host to start it again: in production, where it is restarted. In development `pnpm dev` would not.
   */
  restartOnRequest: boolean
  /** `SHADE_STOP_GRACE_MS`, or its default: 120 s on `admin` and `all` in production, where uploads are served, else 30 s. */
  stopGraceMs: number
  /** `SHADE_HEALTH_PORT` as a number, or null while it is not set (the API's port then listens at once). */
  healthPort: number | null
  /** `SHADE_DRAIN_DELAY_MS`, or its default: 3 s in production, 0 otherwise. */
  drainDelayMs: number
  storageBaseUrl: string
  /** `SHADE_SECURITY_CONTACT` as URIs, the SHADE project's when it is empty (`/.well-known/security.txt`). */
  securityContacts: string[]
  /** `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN` (decision 0006 point 2), or null without a host. */
  programHost: { url: string, token: string } | null
  /** The built-in backups (decision 0007 point 9), or null while SHADE_BACKUP_URL is not set. */
  backups: BackupConfig | null
  /** Team sign-in through the client's identity providers (decision 0009 point 10), or null while none is set. */
  oidc: TeamOidcOptions | null
  /** The metrics endpoint (decision 0018 point 11.4), or null while SHADE_METRICS_PORT is not set. */
  metrics: { port: number, token: string } | null
  /** The OpenTelemetry exporter (decision 0018 point 11.3), or null: the standard `OTEL_*` settings, parsed. */
  telemetry: { endpoint: string, headers: Record<string, string>, serviceName: string } | null
  /** Error reporting (decision 0018 point 11.5): the parsed DSN (null while none is set), and the two other settings. */
  errorReporting: { dsn: SentryDsn | null, site: boolean, environment: string | null }
}

/** A Sentry DSN, taken apart: where its envelopes go and the key that signs them. */
export interface SentryDsn {
  key: string
  /** `<scheme>://<host>[:port]`, with any path before the project. */
  origin: string
  project: string
  /** `<origin>/api/<project>/envelope/` */
  envelopeUrl: string
}

/**
 * `https://<key>@<host>/<project>` as a DSN, or null when it is not one. https only (http for this machine, to try it),
 * a public key without a secret, a numeric project id, and no query or fragment.
 */
export function parseSentryDsn(text: string): SentryDsn | null {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return null
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null
  if (!/^[A-Za-z0-9]{8,64}$/.test(url.username) || url.password || url.search || url.hash) return null
  const segments = url.pathname.split('/').filter(Boolean)
  const project = segments.pop()
  if (!project || !/^[0-9]{1,18}$/.test(project)) return null
  const origin = `${url.protocol}//${url.host}${segments.length ? `/${segments.join('/')}` : ''}`
  return { key: url.username, origin, project, envelopeUrl: `${origin}/api/${project}/envelope/` }
}

/**
 * `SHADE_PROVIDER_URLS` (`<module>.<provider>=<url>,…`) by key, or null when a pair is not that: a module's name and a
 * provider's (lowercase words joined by hyphens) and an http or https address without a user or password.
 */
export function providerUrls(text: string): Record<string, string> | null {
  const urls: Record<string, string> = {}
  for (const pair of text.split(',').map(item => item.trim()).filter(Boolean)) {
    const at = pair.indexOf('=')
    const key = pair.slice(0, at).trim()
    if (at < 1 || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*\.[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(key)) return null
    let url: URL
    try {
      url = new URL(pair.slice(at + 1).trim())
    } catch {
      return null
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null
    urls[key] = url.href.replace(/\/+$/, '')
  }
  return urls
}

/** `OTEL_EXPORTER_OTLP_HEADERS` (`a=b,c=d`, values percent-encoded) as headers, or null when a pair is not `name=value`. */
export function otlpHeaders(text: string): Record<string, string> | null {
  const headers: Record<string, string> = {}
  for (const pair of text.split(',').map(item => item.trim()).filter(Boolean)) {
    const at = pair.indexOf('=')
    if (at < 1) return null
    try {
      headers[pair.slice(0, at).trim()] = decodeURIComponent(pair.slice(at + 1).trim())
    } catch {
      return null
    }
  }
  return headers
}

/** What is wrong with the addresses, or null: an address has a path, a query or a scheme other than http(s), and a host never holds a comma — one there means a list of addresses slipped in (Coolify's SERVICE_FQDN_* with several domains on one service is comma-separated, coollabsio/coolify#10824). */
export function addressProblem(apiUrl: string, adminUrl: string): string | null {
  for (const [name, value] of [['SHADE_API_URL', apiUrl], ['SHADE_ADMIN_URL', adminUrl]] as const) {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return `${name} must start with https:// (or http:// for a local address)`
    if (url.host.includes(',')) return `${name} is a list of addresses ("${url.host}"), not one: set it to a single address, such as https://admin.example.com`
    if (url.pathname !== '/' || url.search || url.hash) return `${name} must be an address without a path, such as https://admin.example.com`
  }
  return null
}

/** Whether `host` is `domain` or one of its subdomains. */
const withinDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/**
 * `SHADE_ACCOUNT_COOKIE_DOMAIN` checked against the user address: a domain name (no scheme, port or path, at least two
 * labels) that the user address's host is, or is under, so the cookie can be set for it. Null when it is fine or unset.
 */
export function accountCookieDomainProblem(domain: string, accountUrl: string): string | null {
  if (!domain) return null
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(domain)) return `SHADE_ACCOUNT_COOKIE_DOMAIN must be a domain name such as example.org, without a scheme, port or path: ${domain}`
  const host = new URL(accountUrl).hostname
  return withinDomain(host, domain) ? null : `SHADE_ACCOUNT_COOKIE_DOMAIN (${domain}) must be the user address's domain or a parent of it (${host}, SHADE_ACCOUNT_URL or SHADE_API_URL)`
}

/**
 * Visitor emails link to `accountUrl`, and the sign-in cookie is set there: it must be the site's host (decisions
 * 0009, 0016), unless a cookie domain (`SHADE_ACCOUNT_COOKIE_DOMAIN`) says the site is on a static host whose island
 * route runs under the user address (plan FK1); then the site must be outside that domain, or its host would get every
 * signed-in visitor's cookie. Ports may differ (local). Returns the warning to log at start, or null.
 */
export function accountUrlWarning(accountUrl: string, siteOrigin: string, cookieDomain?: string): string | null {
  const accountHost = new URL(accountUrl).host
  const siteHost = new URL(siteOrigin).hostname
  if (cookieDomain) {
    return withinDomain(siteHost, cookieDomain)
      ? `Accounts: the sign-in cookie is set for ${cookieDomain} (SHADE_ACCOUNT_COOKIE_DOMAIN), which the site (${siteHost}) is part of: whatever serves the site gets every signed-in visitor's cookie. Set it to ${accountHost}'s own domain instead.`
      : null
  }
  return new URL(accountUrl).hostname === siteHost
    ? null
    : `Accounts: links and the sign-in cookie go to ${accountHost}, not the site (${siteHost}). Set SHADE_ACCOUNT_URL to the site's address when the site has accounts.`
}

/** Where this image's release file comes from (`update-preview`, decision 0004 point 6): core's migrations and the operator steps. */
export function readReleasePaths(env: NodeJS.ProcessEnv = process.env): { migrationsDir: string, operatorStepsFile: string } {
  const values = unsetEmpty(env)
  return {
    migrationsDir: resolve(Env.shape.MIGRATIONS_DIR.parse(values.MIGRATIONS_DIR)),
    operatorStepsFile: resolve(Env.shape.OPERATOR_STEPS_FILE.parse(values.OPERATOR_STEPS_FILE))
  }
}

/** DATABASE_URL alone, checked as the API checks it, for console commands that need nothing else (create-admin). */
export function readDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const parsed = Env.shape.DATABASE_URL.safeParse(env.DATABASE_URL)
  return parsed.success ? parsed.data : null
}

/**
 * APP_SECRET alone, checked as the API checks it, for console commands that store secrets the API must read back
 * (`settings`): sealed with the same key. Null when unset or too short.
 */
export function readAppSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const parsed = Env.shape.APP_SECRET.safeParse(env.APP_SECRET)
  return parsed.success ? parsed.data : null
}

/** APP_SECRET_PREVIOUS alone, checked as the API checks it, for `doctor`: the secrets, or null when one is too short. */
export function readAppSecretPrevious(env: NodeJS.ProcessEnv = process.env): string[] | null {
  const parsed = Env.shape.APP_SECRET_PREVIOUS.safeParse(unsetEmpty(env).APP_SECRET_PREVIOUS)
  return parsed.success ? parsed.data : null
}

/** REDIS_URL alone, checked as the API checks it, for console commands that announce a change (maintenance); null when unset or invalid. */
export function readRedisUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const parsed = Env.shape.REDIS_URL.safeParse(env.REDIS_URL)
  return parsed.success ? parsed.data : null
}

/**
 * SHADE_BACKUP_KEY alone, for the restore command (decision 0007 point 10.7): with --from only the key is needed, so it is
 * read here without SHADE_BACKUP_URL. The text, trimmed, or null when unset; its bytes are read where it opens a backup
 * (`parseBackupKey`), as the API's own check does.
 */
export function readBackupKey(env: NodeJS.ProcessEnv = process.env): string | null {
  return Env.shape.SHADE_BACKUP_KEY.parse(unsetEmpty(env).SHADE_BACKUP_KEY).trim() || null
}

/**
 * The API's config for the restore command: `loadConfig`'s, except that a backup key without SHADE_BACKUP_URL is not
 * refused (the command reads it with `readBackupKey`), and is then left out of the config.
 */
export function loadRestoreConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return loadConfig(env.SHADE_BACKUP_URL ? env : { ...env, SHADE_BACKUP_KEY: '' })
}

/** The same database, by where it is: host, port and name (the user and the password do not make another database). */
const placeOf = (address: string): string | null => {
  try {
    const url = new URL(address)
    return `${url.hostname.toLowerCase()}:${url.port || '5432'}/${decodeURIComponent(url.pathname.replace(/^\//, ''))}`
  } catch {
    return null
  }
}

/** What is wrong with the rehearsal's database address, or null: a Postgres address, and not the instance's own database. */
export function rehearsalDatabaseProblem(rehearsal: string, own: string): string | null {
  const place = placeOf(rehearsal)
  if (!place || !/^postgres(ql)?:/.test(rehearsal)) return 'SHADE_BACKUP_REHEARSAL_DATABASE_URL is not a Postgres address: postgres://user:password@host:5432/database'
  if (place === placeOf(own)) return 'SHADE_BACKUP_REHEARSAL_DATABASE_URL is the instance\'s own database: the rehearsal empties its database after each run, so it needs a database of its own'
  return null
}

/** `SHADE_BACKUP_*`, once `SHADE_BACKUP_URL` is set (the checks above have passed). */
/** The `SHADE_OIDC_*` settings as the environment gives them. */
type OidcEnv = Pick<Env, 'SHADE_OIDC_MICROSOFT_TENANT_ID' | 'SHADE_OIDC_MICROSOFT_CLIENT_ID' | 'SHADE_OIDC_MICROSOFT_CLIENT_SECRET' | 'SHADE_OIDC_GOOGLE_CLIENT_ID'
  | 'SHADE_OIDC_GOOGLE_CLIENT_SECRET' | 'SHADE_OIDC_KEYCLOAK_ISSUER' | 'SHADE_OIDC_KEYCLOAK_CLIENT_ID' | 'SHADE_OIDC_KEYCLOAK_CLIENT_SECRET' | 'SHADE_OIDC_DOMAINS' | 'SHADE_OIDC_REQUIRED'>

/** Each preset's settings: the client id switches it on, and the others go with it. */
const OIDC_SETTINGS = {
  microsoft: { clientId: 'SHADE_OIDC_MICROSOFT_CLIENT_ID', with: ['SHADE_OIDC_MICROSOFT_CLIENT_SECRET', 'SHADE_OIDC_MICROSOFT_TENANT_ID'] },
  google: { clientId: 'SHADE_OIDC_GOOGLE_CLIENT_ID', with: ['SHADE_OIDC_GOOGLE_CLIENT_SECRET'] },
  keycloak: { clientId: 'SHADE_OIDC_KEYCLOAK_CLIENT_ID', with: ['SHADE_OIDC_KEYCLOAK_CLIENT_SECRET', 'SHADE_OIDC_KEYCLOAK_ISSUER'] }
} as const satisfies Record<TeamOidcProviderId, { clientId: keyof OidcEnv, with: readonly (keyof OidcEnv)[] }>

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** `SHADE_OIDC_DOMAINS` in lower case, or null when one of them is not a domain. */
function oidcDomains(text: string): string[] | null {
  const domains = text.split(',').map(domain => domain.trim().toLowerCase()).filter(Boolean)
  return domains.every(domain => DOMAIN.test(domain)) ? domains : null
}

/** A Keycloak realm's issuer without its trailing slash, or null: https (http only on this machine), no user, query or fragment. */
function oidcIssuer(text: string): string | null {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local)) || url.username || url.password || url.search || url.hash) return null
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/** What is wrong with the `SHADE_OIDC_*` settings, by setting (refused at start, in English). */
function oidcProblems(value: OidcEnv): { name: string, message: string, key?: string }[] {
  const problems: { name: string, message: string, key?: string }[] = []
  let any = false
  for (const settings of Object.values(OIDC_SETTINGS)) {
    const on = !!value[settings.clientId]
    any ||= on
    for (const name of settings.with) {
      if (on && !value[name]) problems.push({ name, message: `${name} is required with ${settings.clientId}` })
      if (!on && value[name]) problems.push({ name, message: `${name} is set without ${settings.clientId}: set the client id to sign in through it, or leave it out` })
    }
  }
  if (value.SHADE_OIDC_MICROSOFT_CLIENT_ID && value.SHADE_OIDC_MICROSOFT_TENANT_ID && !GUID.test(value.SHADE_OIDC_MICROSOFT_TENANT_ID)) {
    problems.push({ name: 'SHADE_OIDC_MICROSOFT_TENANT_ID', message: 'SHADE_OIDC_MICROSOFT_TENANT_ID is the tenant\'s id, a GUID (never common, organizations or consumers)', key: 'api.errors.oidcTenant' })
  }
  if (value.SHADE_OIDC_KEYCLOAK_CLIENT_ID && value.SHADE_OIDC_KEYCLOAK_ISSUER && !oidcIssuer(value.SHADE_OIDC_KEYCLOAK_ISSUER)) {
    problems.push({ name: 'SHADE_OIDC_KEYCLOAK_ISSUER', message: 'SHADE_OIDC_KEYCLOAK_ISSUER is an https address without a query, such as https://login.example.org/realms/team', key: 'api.errors.oidcIssuer' })
  }
  if (any) {
    const domains = oidcDomains(value.SHADE_OIDC_DOMAINS)
    if (domains === null) problems.push({ name: 'SHADE_OIDC_DOMAINS', message: 'SHADE_OIDC_DOMAINS is email domains separated by commas, such as example.org,example.nl', key: 'api.errors.oidcDomains' })
    else if (!domains.length) problems.push({ name: 'SHADE_OIDC_DOMAINS', message: 'SHADE_OIDC_DOMAINS is required with an identity provider: the email domains the team signs in with', key: 'api.errors.oidcDomainsRequired' })
  } else {
    if (value.SHADE_OIDC_DOMAINS) problems.push({ name: 'SHADE_OIDC_DOMAINS', message: 'SHADE_OIDC_DOMAINS is set without an identity provider', key: 'api.errors.oidcDomainsAlone' })
    if (value.SHADE_OIDC_REQUIRED) problems.push({ name: 'SHADE_OIDC_REQUIRED', message: 'SHADE_OIDC_REQUIRED is set without an identity provider: the team would have no way to sign in', key: 'api.errors.oidcRequiredAlone' })
  }
  return problems
}

/** The team's identity providers (decision 0009 point 10), or null with none; the settings were checked by `oidcProblems`. */
function oidcConfig(value: OidcEnv): TeamOidcOptions | null {
  const providers: TeamOidcProvider[] = []
  if (value.SHADE_OIDC_MICROSOFT_CLIENT_ID) {
    providers.push({ id: 'microsoft', clientId: value.SHADE_OIDC_MICROSOFT_CLIENT_ID, clientSecret: value.SHADE_OIDC_MICROSOFT_CLIENT_SECRET, tenantId: value.SHADE_OIDC_MICROSOFT_TENANT_ID.toLowerCase() })
  }
  if (value.SHADE_OIDC_GOOGLE_CLIENT_ID) {
    providers.push({ id: 'google', clientId: value.SHADE_OIDC_GOOGLE_CLIENT_ID, clientSecret: value.SHADE_OIDC_GOOGLE_CLIENT_SECRET })
  }
  if (value.SHADE_OIDC_KEYCLOAK_CLIENT_ID) {
    providers.push({ id: 'keycloak', clientId: value.SHADE_OIDC_KEYCLOAK_CLIENT_ID, clientSecret: value.SHADE_OIDC_KEYCLOAK_CLIENT_SECRET, issuer: oidcIssuer(value.SHADE_OIDC_KEYCLOAK_ISSUER)! })
  }
  if (!providers.length) return null
  return { providers, domains: oidcDomains(value.SHADE_OIDC_DOMAINS)!, required: value.SHADE_OIDC_REQUIRED }
}

function backupConfig(value: Env): BackupConfig {
  const [bucket = '', ...path] = value.SHADE_BACKUP_URL.slice('s3://'.length).split('/')
  return {
    bucket,
    prefix: path.join('/').replace(/^\/+|\/+$/g, ''),
    region: value.SHADE_BACKUP_S3_REGION,
    endpoint: value.SHADE_BACKUP_S3_ENDPOINT || undefined,
    accessKeyId: value.SHADE_BACKUP_S3_ACCESS_KEY_ID,
    secretAccessKey: value.SHADE_BACKUP_S3_SECRET_ACCESS_KEY,
    forcePathStyle: value.SHADE_BACKUP_S3_FORCE_PATH_STYLE,
    key: parseBackupKey(value.SHADE_BACKUP_KEY),
    cron: value.SHADE_BACKUP_CRON,
    timeZone: value.SHADE_BACKUP_TIME_ZONE || undefined,
    keep: { daily: value.SHADE_BACKUP_KEEP_DAILY, weekly: value.SHADE_BACKUP_KEEP_WEEKLY, monthly: value.SHADE_BACKUP_KEEP_MONTHLY },
    pgDump: value.SHADE_BACKUP_PG_DUMP,
    pgRestore: value.SHADE_BACKUP_PG_RESTORE,
    rehearsalDatabaseUrl: value.SHADE_BACKUP_REHEARSAL_DATABASE_URL || undefined,
    beforeMigrate: value.SHADE_BACKUP_BEFORE_MIGRATE
  }
}

/** Parses the environment; prints every problem, grouped by family, and exits on invalid configuration. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const read = readConfig(env)
  if ('problems' in read) {
    const count = read.problems.length
    console.error(`[config] SHADE refuses to start: ${count} problem${count === 1 ? '' : 's'} in its configuration.`)
    for (const group of groupProblems(read.problems)) {
      console.error(`[config] ${group.family}:`)
      for (const problem of group.problems) console.error(`[config]   ${problem}`)
    }
    process.exit(1)
  }
  return read.config
}

/**
 * The environment parsed as `loadConfig` does, or every problem it would refuse to start for (`doctor`), never
 * exiting. `options.releaseBuild` says whether this runs from a SHADE image; the default reads the image's marker.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env, options: { releaseBuild?: boolean } = {}): { config: Config } | { problems: string[] } {
  // The public role takes no backups and reads none of their settings, whatever its host gives it (Coolify gives every
  // container every variable): it neither needs SHADE_BACKUP_KEY nor holds the bucket's keys. Each role reads only the
  // database addresses it uses: the owner's the admin, the backup role's the worker, neither the public role.
  // Without an address SHADE would start on localhost and hand out links, webhooks and sign-in cookies for it: in production
  // that is a setup mistake (a host that leaves the variable empty), not a default.
  if (env.NODE_ENV === 'production' && !unsetEmpty(env).SHADE_API_URL) {
    return { problems: ['SHADE_API_URL: not set. Set it to the address the API answers on (https://admin.example.com), or on Coolify give the router service a domain'] }
  }
  const parsed = Env.safeParse(unsetEmpty(withoutDatabaseRolesOthersHold(env.SHADE_API_ROLE === 'public' ? withoutBackupSettings(env) : env)))
  if (!parsed.success) return { problems: parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`) }
  const value = parsed.data
  const devModules = devModuleFolders(value.SHADE_DEV_MODULES, fileURLToPath(new URL('../../../', import.meta.url)))
  // A SHADE image refuses the development-only variables whatever the environment says (the marker is baked in, not
  // an env var an operator could change): unsigned module folders and test entities load only from the repository.
  const release = options.releaseBuild ?? isReleaseBuild()
  const devOnly = [...devModules.length ? ['SHADE_DEV_MODULES'] : [], ...value.SHADE_TEST_ENTITIES ? ['SHADE_TEST_ENTITIES'] : []]
  if (release && devOnly.length) {
    return { problems: devOnly.map(name => `${name} is refused in a release build: an image loads signed modules and no test entities (decision 0011). These work when SHADE runs from the repository (pnpm dev), not from an image.`) }
  }
  const refusal = devModulesRefusal(env.NODE_ENV, devModules)
  if (refusal) return { problems: [refusal] }
  // The env file (env-file.ts) never where SHADE serves files from.
  const served = [value.ADMIN_DIST, ...(value.STORAGE_DRIVER === 'local' ? [value.STORAGE_LOCAL_ROOT] : []), value.MODULE_PACKAGES_DIR]
  const exposed = envFiles(env.SHADE_ENV_FILE).map(file => servedFolderProblem(file, served)).find(Boolean) ?? null
  if (exposed) return { problems: [exposed] }
  const apiUrl = value.SHADE_API_URL.replace(/\/+$/, '')
  const adminUrl = (value.SHADE_ADMIN_URL || value.SHADE_API_URL).replace(/\/+$/, '')
  const addresses = addressProblem(apiUrl, adminUrl)
  if (addresses) return { problems: [addresses] }
  const accountUrl = (value.SHADE_ACCOUNT_URL || apiUrl).replace(/\/+$/, '')
  const cookieDomain = accountCookieDomainProblem(value.SHADE_ACCOUNT_COOKIE_DOMAIN, accountUrl)
  if (cookieDomain) return { problems: [cookieDomain] }
  return { config: {
    ...value,
    STORAGE_LOCAL_ROOT: resolve(value.STORAGE_LOCAL_ROOT),
    ADMIN_DIST: resolve(value.ADMIN_DIST),
    MIGRATIONS_DIR: resolve(value.MIGRATIONS_DIR),
    OPERATOR_STEPS_FILE: resolve(value.OPERATOR_STEPS_FILE),
    LOCALES_DIR: resolve(value.LOCALES_DIR),
    MODULE_PACKAGES_DIR: resolve(value.MODULE_PACKAGES_DIR),
    serveAdmin: value.SHADE_API_ROLE === 'admin' || value.SHADE_API_ROLE === 'all',
    servePublic: value.SHADE_API_ROLE === 'public' || value.SHADE_API_ROLE === 'all',
    runsBackground: value.SHADE_API_ROLE === 'worker' || value.SHADE_API_ROLE === 'all',
    healthOnly: value.SHADE_API_ROLE === 'worker',
    moduleApprovals: value.SHADE_PACKAGE_APPROVAL,
    testEntities: value.SHADE_TEST_ENTITIES,
    moduleCatalogue: value.SHADE_MODULE_CATALOGUE || null,
    flavour: (value.SHADE_FLAVOUR || null) as FlavourId | null,
    updateFeedUrl: value.SHADE_UPDATE_FEED_URL || null,
    limits: Object.fromEntries(Object.entries({
      'storage': value.SHADE_LIMIT_STORAGE_MB,
      'database': value.SHADE_LIMIT_DATABASE_MB,
      'entries': value.SHADE_LIMIT_ENTRIES,
      'team-members': value.SHADE_LIMIT_TEAM_MEMBERS,
      'accounts': value.SHADE_LIMIT_ACCOUNTS,
      'emails-per-day': value.SHADE_LIMIT_EMAILS_PER_DAY,
      'queued-jobs': value.SHADE_LIMIT_QUEUED_JOBS,
      'api-requests': value.SHADE_LIMIT_API_REQUESTS_PER_MONTH
    }).filter(([, max]) => max !== null)) as Partial<Record<LimitName, number>>,
    accountUrl,
    accountCookieDomain: value.SHADE_ACCOUNT_COOKIE_DOMAIN || undefined,
    apiUrl,
    adminUrl,
    trustedModuleKeys: parseTrustedKeys(value.SHADE_TRUSTED_MODULE_KEYS),
    // Not from the environment: the image's `release-keys.json` (kernel/modules/release-keys.ts), read once at start.
    releaseKeys: loadReleaseKeys(),
    providerUrls: providerUrls(value.SHADE_PROVIDER_URLS) ?? {},
    devModules,
    restartOnRequest: env.NODE_ENV === 'production',
    stopGraceMs: value.SHADE_STOP_GRACE_MS ?? (env.NODE_ENV === 'production' && (value.SHADE_API_ROLE === 'admin' || value.SHADE_API_ROLE === 'all') ? 120_000 : 30_000),
    healthPort: value.SHADE_HEALTH_PORT ? Number(value.SHADE_HEALTH_PORT) : null,
    drainDelayMs: value.SHADE_DRAIN_DELAY_MS ?? (env.NODE_ENV === 'production' ? 3_000 : 0),
    storageBaseUrl: value.STORAGE_PUBLIC_BASE_URL || `${apiUrl}/uploads`,
    securityContacts: securityContacts(value.SHADE_SECURITY_CONTACT),
    metrics: value.SHADE_METRICS_PORT ? { port: Number(value.SHADE_METRICS_PORT), token: value.SHADE_METRICS_TOKEN } : null,
    telemetry: value.OTEL_EXPORTER_OTLP_ENDPOINT
      ? { endpoint: value.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/+$/, ''), headers: otlpHeaders(value.OTEL_EXPORTER_OTLP_HEADERS) ?? {}, serviceName: value.OTEL_SERVICE_NAME }
      : null,
    errorReporting: {
      dsn: value.SHADE_ERROR_REPORTING_DSN ? parseSentryDsn(value.SHADE_ERROR_REPORTING_DSN) : null,
      site: value.SHADE_ERROR_REPORTING_SITE,
      environment: value.SHADE_ERROR_REPORTING_ENVIRONMENT || null
    },
    backups: value.SHADE_BACKUP_URL ? backupConfig(value) : null,
    oidc: oidcConfig(value),
    programHost: value.SHADE_PROGRAMS_URL ? { url: value.SHADE_PROGRAMS_URL.replace(/\/+$/, ''), token: value.SHADE_PROGRAMS_TOKEN } : null
  } }
}
