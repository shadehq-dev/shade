import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseTrustedKeys, type TrustedPluginKey } from '@shadecms/shade/core'
import { devPluginFolders, devPluginsRefusal } from '@shadecms/shade/plugins'
import * as z from 'zod'

const bool = z.enum(['true', 'false', '1', '0', '']).transform(value => value === 'true' || value === '1')

/**
 * Every environment variable the API reads, parsed once at start. Nothing else reads `process.env`.
 * Documented in .env.example.
 */
const Env = z.object({
  /** `admin`: editors, build, MCP. `public`: visitor-facing routes. `all`: both (development, small sites). */
  SHADE_API_ROLE: z.enum(['admin', 'public', 'all']).default('all'),
  /** Where the API's own server listens (src/server.ts). */
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default('0.0.0.0'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /** Signs sessions and preview tokens. Long, random, stable. */
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),

  /** Public URL of the admin and API, without trailing slash. */
  PUBLIC_URL: z.url().default('http://localhost:3000'),
  /** Public URL of the site; the only origin allowed to call public routes from a browser. */
  SITE_URL: z.url().default('http://localhost:4321'),
  /**
   * Where visitors' browsers reach `/api/visitor` (forms, accounts), the same value the site is built with. In the
   * documented deployment that is the site's own domain (its Caddy passes `/api/visitor` on), so visitor email
   * links, and the sign-in cookie they set, land on the site. Empty = PUBLIC_URL.
   */
  SHADE_VISITOR_URL: z.union([z.url(), z.literal('')]).default(''),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_ROOT: z.string().default('.data/uploads'),
  /** Public base URL of stored files. Empty = `${PUBLIC_URL}/uploads`. */
  STORAGE_PUBLIC_BASE_URL: z.string().default(''),
  STORAGE_S3_BUCKET: z.string().default(''),
  STORAGE_S3_REGION: z.string().default('auto'),
  STORAGE_S3_ENDPOINT: z.string().default(''),
  STORAGE_S3_ACCESS_KEY_ID: z.string().default(''),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().default(''),
  STORAGE_S3_FORCE_PATH_STYLE: bool.default(false),
  STORAGE_S3_PREFIX: z.string().default(''),

  /** The admin's built files (`nuxt generate`), served by the admin role (decision 0033). The image puts them in /app/admin. */
  ADMIN_DIST: z.string().default('../admin/.output/public'),

  MIGRATE_ON_START: bool.default(false),
  MIGRATIONS_DIR: z.string().default('../../shade/platform/db/migrations'),
  /** One folder per plugin (`<PLUGINS_DIR>/<name>/migrations`). The image copies their migrations to /app/plugins. */
  PLUGINS_DIR: z.string().default('../../shade/plugins'),
  /** Uploaded plugins (decision 0040): the V8 heap per plugin process in MB, and its CPU cap in percent of one core. */
  SANDBOX_MEMORY_MB: z.coerce.number().int().min(16).max(4096).default(128),
  SANDBOX_CPU_PERCENT: z.coerce.number().int().min(1).max(400).default(50),
  /**
   * Keys uploaded plugins may be signed with (decision 0040): `name=<Ed25519 public key, base64>`, comma-separated.
   * A plugin signed with one installs even while uploads are not allowed. `pnpm --filter @shadecms/api plugin:keys`.
   */
  SHADE_TRUSTED_PLUGIN_KEYS: z.string().default(''),
  /** SHADE's own browser tests only: also load `TEST_PLUGINS` (a consent category for the site's banner test). */
  SHADE_TEST_PLUGINS: bool.default(false),
  /**
   * Development only (decision 0044): plugin folders to load as if installed, comma-separated, relative to the
   * repository (`../shade-plugin-appointments`). A folder's plugin replaces the catalog's of the same name.
   */
  SHADE_DEV_PLUGINS: z.string().default(''),
  /** Where installed plugin packages are unpacked at start (decision 0044); emptied every start. */
  PLUGIN_PACKAGES_DIR: z.string().default('.data/plugin-packages'),
  DEPLOY_DEBOUNCE_MS: z.coerce.number().int().min(0).default(30_000),
  /** A steady stream of changes still deploys this long after the first one (at least the debounce). */
  DEPLOY_MAX_WAIT_MS: z.coerce.number().int().min(0).default(120_000),

  /** JSON body limit for ordinary requests. Uploads have their own limit (MAX_UPLOAD_BYTES). */
  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).default(1024 * 1024),
  /** Mollie's API. Only changed for tests (a local stand-in) or a proxy. */
  MOLLIE_API_URL: z.url().default('https://api.mollie.com/v2')
}).superRefine((value, context) => {
  // S3 needs its bucket, keys and the bucket's public URL (`/uploads` only serves local files): refused at start, not at the first upload.
  if (value.STORAGE_DRIVER !== 's3') return
  for (const name of ['STORAGE_S3_BUCKET', 'STORAGE_S3_ACCESS_KEY_ID', 'STORAGE_S3_SECRET_ACCESS_KEY', 'STORAGE_PUBLIC_BASE_URL'] as const) {
    if (!value[name]) context.addIssue({ code: 'custom', path: [name], message: `${name} is required when STORAGE_DRIVER is s3` })
  }
})

export type Env = z.infer<typeof Env>

export interface Config extends Env {
  /** Whether this process serves the admin routes. */
  serveAdmin: boolean
  /** Whether this process serves the visitor-facing routes. */
  servePublic: boolean
  siteOrigin: string
  /** Where visitors reach `/api/visitor`, without trailing slash: SHADE_VISITOR_URL, else PUBLIC_URL. */
  visitorUrl: string
  /** `SHADE_TRUSTED_PLUGIN_KEYS`, parsed (decision 0040). */
  trustedPluginKeys: TrustedPluginKey[]
  /** `SHADE_DEV_PLUGINS`, as absolute folders; empty in production (refused there). */
  devPlugins: string[]
  /**
   * Whether a restart an admin asks for (installed plugin packages, decision 0044) stops this process, for the
   * platform to start it again: in production, where Coolify restarts it. In development `pnpm dev` would not.
   */
  restartOnRequest: boolean
  storageBaseUrl: string
}

/**
 * In development, reads the repo-root `.env` into `process.env` (variables already set win). Done here rather than
 * with `tsx --env-file-if-exists`: under `pnpm --parallel` (root `pnpm dev`) pnpm 10's own executable takes that flag
 * and the API never starts. In production (`NODE_ENV=production`, the image) the platform sets the variables.
 */
export function loadDevEnvFile(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production') return
  const file = fileURLToPath(new URL('../../../.env', import.meta.url))
  if (existsSync(file)) process.loadEnvFile(file)
}

/**
 * Variables still named after SHADE's old name: ignored, so a `.env` from before the rename silently runs on
 * defaults. Said at start instead.
 */
export function legacyEnvWarnings(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env)
    .filter(key => key.startsWith('LEGACY_'))
    .map(key => `${key} is ignored: SHADE reads ${key.replace(/^LEGACY_/, 'SHADE_')} (compare your .env with .env.example)`)
}

/** Parses the environment; prints every problem and exits on invalid configuration. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) console.error(`[config] ${issue.path.join('.')}: ${issue.message}`)
    process.exit(1)
  }
  const value = parsed.data
  for (const warning of legacyEnvWarnings(env)) console.warn(`[config] ${warning}`)
  const devPlugins = devPluginFolders(value.SHADE_DEV_PLUGINS, fileURLToPath(new URL('../../../', import.meta.url)))
  const refusal = devPluginsRefusal(env.NODE_ENV, devPlugins)
  if (refusal) {
    console.error(`[config] ${refusal}`)
    process.exit(1)
  }
  const visitorUrl = (value.SHADE_VISITOR_URL || value.PUBLIC_URL).replace(/\/+$/, '')
  // Visitor emails link to `visitorUrl`, and the sign-in cookie is set there: it must be the site's host (decisions
  // 0014, 0016). Said at start, since visitor accounts are switched on in the CMS, not here. Ports may differ (local).
  const siteHost = new URL(value.SITE_URL).hostname
  if (new URL(visitorUrl).hostname !== siteHost) {
    console.warn(`[config] Visitor accounts: links and the sign-in cookie go to ${new URL(visitorUrl).host}, not the site (${siteHost}). Set SHADE_VISITOR_URL to SITE_URL when visitors have accounts.`)
  }
  return {
    ...value,
    STORAGE_LOCAL_ROOT: resolve(value.STORAGE_LOCAL_ROOT),
    ADMIN_DIST: resolve(value.ADMIN_DIST),
    MIGRATIONS_DIR: resolve(value.MIGRATIONS_DIR),
    PLUGINS_DIR: resolve(value.PLUGINS_DIR),
    PLUGIN_PACKAGES_DIR: resolve(value.PLUGIN_PACKAGES_DIR),
    serveAdmin: value.SHADE_API_ROLE !== 'public',
    servePublic: value.SHADE_API_ROLE !== 'admin',
    siteOrigin: new URL(value.SITE_URL).origin,
    visitorUrl,
    trustedPluginKeys: parseTrustedKeys(value.SHADE_TRUSTED_PLUGIN_KEYS),
    devPlugins,
    restartOnRequest: env.NODE_ENV === 'production',
    storageBaseUrl: value.STORAGE_PUBLIC_BASE_URL || `${value.PUBLIC_URL.replace(/\/+$/, '')}/uploads`
  }
}
