/**
 * Writes the files of a SHADE server into /etc/shade: the part of `shade install` and `shade update` that
 * runs inside SHADE's image. The `shade` script on the server (deploy/server/shade) runs it as root with /etc/shade
 * mounted, then starts the containers; nothing here talks to Docker.
 *
 *   install --api-domain <domain> --email <address> --image <ref> [--admin-domain <domain>] [--site-domain <domain>]
 *           [--small] [--staging | --acme-server <url>] [--force] [--dir /etc/shade]
 *   install --refresh --image <ref> [--dir /etc/shade]
 *
 * Install prints the settings and the environment files exactly as it writes them before writing anything (the password
 * files are named, never printed), then writes, each readable only by the container that needs it:
 * - `.env`: the server's settings for Docker Compose (the image, the domains, the profile). No secret is in it.
 * - `shade.env`: SHADE's env file (env-file.ts's `envFileText`), with a new APP_SECRET and the passwords of the database
 *   role SHADE runs as and of Redis, for SHADE's user (uid 1000), mode 600.
 * - `shade-owner.env` and `shade-backup.env`: the database owner's address, mounted in the admin only, and the backup
 *   role's, in the worker only (decision 0007 point 9), for SHADE's user, mode 600.
 * - `postgres-password`, `shade-db-password`, `shade-db-owner-password`, `shade-db-backup-password` (and
 *   `rehearsal-password`): for Postgres's user (uid 70), mode 600.
 * - `redis.conf`: Redis's settings and password, for Valkey's user (uid 999), mode 600.
 * - `compose.yml`: deploy/server/compose.yml (or compose.small.yml) from this image; `compose.override.yml`, empty, for
 *   the operator's own services (the site), never written again.
 * - `caddy/Caddyfile`: the proxy's settings and SHADE's routes (deploy/caddy.ts); `caddy/Caddyfile.local`, a comment, for the
 *   operator's own additions, never written again (the folder is Caddy's `/etc/caddy`); `caddy-data/`, for Caddy's user (uid 1001), mode 700, where its certificates are kept.
 * It refuses when one of them exists. `--force` writes the generated files again but still never a secret: a new
 * APP_SECRET would make the stored secrets unreadable, and new passwords would not match the database's.
 *
 * Refresh (`shade update`) writes the compose file, the Caddyfile and the image in `.env` again, from the new
 * image and the settings in `.env`; it touches no secret (a server without the stickiness policy file gets one).
 */
import { randomBytes } from 'node:crypto'
import { chownSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs, parseEnv } from 'node:util'
import { FLAVOUR_IDS, type FlavourId } from '@shadestack/core/schema'
import type { ServerDomains, ServerProfile } from '../deploy/routes.ts'
import { ACME_SERVER, ADMIN_COOKIE, caddyfile, LETS_ENCRYPT, LETS_ENCRYPT_STAGING } from '../deploy/caddy.ts'
import { envFileText } from '../env-file.ts'

const USAGE = [
  'usage: install --api-domain <domain> --email <address> --image <ref> [--admin-domain <domain>] [--site-domain <domain>]',
  '               [--small] [--staging | --acme-server <url>] [--flavour <website|shop|bookings|bare>] [--force] [--dir /etc/shade]',
  '       install --refresh --image <ref> [--dir /etc/shade]'
].join('\n')

/** The users the containers run as, who own their files. */
export const OWNERS = { shade: [1000, 1000], postgres: [70, 70], valkey: [999, 1000], caddy: [1001, 1001], root: [0, 0] } as const
type Owner = keyof typeof OWNERS

export interface ServerFile {
  /** Relative to the server's folder. */
  path: string
  text: string
  mode: number
  owner: Owner
  /** A secret: never written over, even with --force. */
  secret?: boolean
}

/** What `.env` holds: the server's settings. */
export interface ServerSettings {
  image: string
  profile: ServerProfile
  domains: ServerDomains
  email: string
  caServer: string
}

export interface InstallDeps {
  /** Where SHADE's image keeps deploy/server/ (`/app/deploy`). */
  deployDir: string
  chown: (path: string, uid: number, gid: number) => void
  out: (line: string) => void
}

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
/** An address Let's Encrypt can write to, and nothing the Caddyfile's syntax would read as more (the characters ACME_SERVER leaves out). */
const EMAIL = /^[^\s@"'\\{}`$]+@[^\s@"'\\{}`$]+\.[^\s@"'\\{}`$]+$/
/** The first line of `caddy/Caddyfile.local`: Caddy warns about an import of an empty file. */
export const LOCAL_CADDYFILE = '# Your own additions, imported by the Caddyfile; shade update never touches this file.'

/** A domain as the Caddyfile and a certificate take it: lower case, no scheme, port or path. */
export function parseDomain(flag: string, value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined
  const domain = value.trim().toLowerCase()
  if (!DOMAIN.test(domain)) throw new Error(`${flag}: "${value}" is not a domain name (such as admin.example.com, without https:// or a path)`)
  return domain
}

const password = () => randomBytes(32).toString('hex')

/** The settings file's text. Docker Compose reads it in /etc/shade: its project, files, profile, and the image. */
export function settingsText(settings: ServerSettings): string {
  const { domains } = settings
  return [
    '# This server\'s settings, written by `shade install`; `shade update` changes SHADE_IMAGE. Docker Compose reads it in',
    '# /etc/shade. No secret is kept here: they are in shade.env and the password files, each readable by its container only.',
    'COMPOSE_PROJECT_NAME=shade',
    'COMPOSE_PATH_SEPARATOR=:',
    'COMPOSE_FILE=compose.yml:compose.override.yml',
    'COMPOSE_PROFILES=proxy',
    `SHADE_IMAGE=${settings.image}`,
    `SHADE_PROFILE=${settings.profile}`,
    `SHADE_API_DOMAIN=${domains.api}`,
    `SHADE_ADMIN_DOMAIN=${domains.admin ?? ''}`,
    `SHADE_SITE_DOMAIN=${domains.site ?? ''}`,
    `SHADE_ACME_EMAIL=${settings.email}`,
    `SHADE_ACME_SERVER=${settings.caServer}`,
    ''
  ].join('\n')
}

/** The settings back from `.env`; throws when it is not one `shade install` wrote. */
export function readSettings(text: string): Omit<ServerSettings, 'image'> {
  const env = parseEnv(text)
  const profile = env.SHADE_PROFILE
  if (profile !== 'split' && profile !== 'small') throw new Error('.env has no SHADE_PROFILE (split or small): is this a folder `shade install` set up?')
  const api = parseDomain('SHADE_API_DOMAIN', env.SHADE_API_DOMAIN)
  if (!api) throw new Error('.env has no SHADE_API_DOMAIN')
  const email = env.SHADE_ACME_EMAIL ?? ''
  if (!EMAIL.test(email)) throw new Error('.env has no valid SHADE_ACME_EMAIL')
  const caServer = env.SHADE_ACME_SERVER ?? ''
  if (!ACME_SERVER.test(caServer)) throw new Error('.env has no SHADE_ACME_SERVER (an https address)')
  const admin = parseDomain('SHADE_ADMIN_DOMAIN', env.SHADE_ADMIN_DOMAIN)
  const site = parseDomain('SHADE_SITE_DOMAIN', env.SHADE_SITE_DOMAIN)
  return { profile, email, caServer, domains: { api, ...admin ? { admin } : {}, ...site ? { site } : {} } }
}

/** The files SHADE's image writes again at every update: the compose file, the Caddyfile and the settings. */
export function generatedFiles(settings: ServerSettings, deployDir: string): ServerFile[] {
  const compose = readFileSync(join(deployDir, settings.profile === 'small' ? 'compose.small.yml' : 'compose.yml'), 'utf8')
  return [
    { path: '.env', text: settingsText(settings), mode: 0o644, owner: 'root' },
    { path: 'compose.yml', text: compose, mode: 0o644, owner: 'root' },
    { path: 'caddy/Caddyfile', text: caddyfile({ email: settings.email, caServer: settings.caServer }, settings.domains, settings.profile), mode: 0o644, owner: 'root' }
  ]
}

/** The admin's stickiness policy with the secret the cookie is keyed with, read by Caddy alone (the Caddyfile imports the file). */
const lbCookieFile = (): ServerFile => ({ path: 'caddy/lb-cookie', text: `lb_policy cookie ${ADMIN_COOKIE} ${password()}\n`, mode: 0o600, owner: 'caddy', secret: true })

/** An env file of one database role's address (SHADE_ENV_FILE lists it after shade.env), for SHADE's user. */
const roleEnvFile = (path: string, note: string, line: string): ServerFile => ({
  path,
  text: `# ${note} (decision 0007 point 9; docs: Self-hosting, "The database's roles")\n${line}\n`,
  mode: 0o600,
  owner: 'shade',
  secret: true
})

/** The secrets of a new server: SHADE's env files and the passwords, generated once. */
export function secretFiles(settings: ServerSettings & { flavour?: string }): ServerFile[] {
  const { domains, profile, flavour } = settings
  const db = password()
  const owner = password()
  const backup = password()
  const redis = password()
  const rehearsal = password()
  const files: ServerFile[] = [
    {
      path: 'shade.env',
      text: envFileText(`https://${domains.api}`, {
        databaseUrl: `postgres://shade_app:${db}@postgres:5432/shade`,
        redisUrl: `redis://:${redis}@redis:6379`,
        ...domains.admin ? { adminUrl: `https://${domains.admin}` } : {},
        ...domains.site ? { accountUrl: `https://${domains.site}` } : {},
        ...flavour ? { flavour } : {},
        server: profile === 'split' ? { rehearsalDatabaseUrl: `postgres://rehearsal:${rehearsal}@postgres-rehearsal:5432/rehearsal` } : {}
      }),
      mode: 0o600,
      owner: 'shade',
      secret: true
    },
    { path: 'postgres-password', text: password(), mode: 0o600, owner: 'postgres', secret: true },
    roleEnvFile('shade-owner.env', 'The database\'s owner, for the migrations: the admin\'s only.', `DATABASE_OWNER_URL=postgres://shade:${owner}@postgres:5432/shade`),
    roleEnvFile('shade-backup.env', 'The backup role, for the backups: the worker\'s only.', `DATABASE_BACKUP_URL=postgres://shade_backup:${backup}@postgres:5432/shade`),
    { path: 'shade-db-password', text: db, mode: 0o600, owner: 'postgres', secret: true },
    { path: 'shade-db-owner-password', text: owner, mode: 0o600, owner: 'postgres', secret: true },
    { path: 'shade-db-backup-password', text: backup, mode: 0o600, owner: 'postgres', secret: true },
    {
      path: 'redis.conf',
      text: [`requirepass ${redis}`, 'maxmemory 64mb', 'maxmemory-policy noeviction', 'appendonly no', 'save ""', ''].join('\n'),
      mode: 0o600,
      owner: 'valkey',
      secret: true
    }
  ]
  files.push(lbCookieFile())
  if (profile === 'split') files.push({ path: 'rehearsal-password', text: rehearsal, mode: 0o600, owner: 'postgres', secret: true })
  return files
}

/** Writes a file whole or not at all, with its mode and owner. */
function put(dir: string, file: ServerFile, deps: InstallDeps): void {
  const target = join(dir, file.path)
  const temporary = `${target}.new`
  writeFileSync(temporary, file.text, { mode: file.mode })
  const [uid, gid] = OWNERS[file.owner]
  deps.chown(temporary, uid, gid)
  renameSync(temporary, target)
}

/** The folders: the server's own for root only, the certificates Caddy's alone; and the files the operator owns. */
function folders(dir: string, deps: InstallDeps): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const data = join(dir, 'caddy-data')
  if (!existsSync(data)) {
    mkdirSync(data, { mode: 0o700 })
    deps.chown(data, ...OWNERS.caddy)
  }
  mkdirSync(join(dir, 'caddy'), { recursive: true, mode: 0o755 })
  const local = join(dir, 'caddy', 'Caddyfile.local')
  if (!existsSync(local)) writeFileSync(local, `${LOCAL_CADDYFILE}\n`, { mode: 0o644 })
  const override = join(dir, 'compose.override.yml')
  if (!existsSync(override)) {
    writeFileSync(override, '# Your own services beside SHADE (the site\'s container, named `site`, listening on 8080). `shade update` never\n# writes this file.\nservices: {}\n', { mode: 0o644 })
  }
}

export interface InstallOptions extends ServerSettings {
  dir: string
  force: boolean
  /** `--flavour`: `SHADE_FLAVOUR` in shade.env (batch RS6d), empty to ask on the first run. */
  flavour?: string
}

/**
 * What `install` writes, printed before anything is written: the settings and the environment files exactly as they go
 * to disk (their values are generated for this server), and the password files by name only, never their value.
 */
export function writtenFilesText(generated: readonly ServerFile[], secrets: readonly ServerFile[]): string {
  const lines = ['The server\'s settings and environment, written before anything starts:']
  for (const file of generated.filter(file => file.path === '.env')) lines.push(`--- ${file.path} (mode ${file.mode.toString(8)}, ${file.owner}) ---`, file.text.trimEnd())
  for (const file of secrets) {
    if (file.path.endsWith('.env')) lines.push(`--- ${file.path} (mode ${file.mode.toString(8)}, ${file.owner}) ---`, file.text.trimEnd())
    else lines.push(`${file.path}: a generated secret (mode ${file.mode.toString(8)}, ${file.owner}); its value is not printed.`)
  }
  for (const file of generated.filter(file => file.path !== '.env')) lines.push(`${file.path}: written from this image (mode ${file.mode.toString(8)}, ${file.owner}).`)
  return lines.join('\n')
}

/** A new server's files. Refuses when one exists, unless `force`; never writes a secret over another. Prints the env it writes first. */
export function install(options: InstallOptions, deps: InstallDeps): void {
  const { dir, force } = options
  const generated = generatedFiles(options, deps.deployDir)
  const secrets = secretFiles(options)
  const existing = [...generated, ...secrets].filter(file => existsSync(join(dir, file.path)))
  if (existing.length && !force) {
    throw new Error(`${dir} has a SHADE server already (${existing.map(file => file.path).join(', ')}): nothing was written. `
      + 'To update it, run `shade update`; to write its compose file and Caddyfile again, `shade install --force` (it keeps every secret).')
  }
  deps.out(writtenFilesText(generated, secrets))
  folders(dir, deps)
  for (const file of generated) put(dir, file, deps)
  const kept: string[] = []
  for (const file of secrets) {
    if (existsSync(join(dir, file.path))) kept.push(file.path)
    else put(dir, file, deps)
  }
  deps.out(`Wrote the server's files in ${dir}${kept.length ? `, keeping ${kept.join(', ')} as they were` : ''}.`)
  if (kept.includes('shade.env')) deps.out('shade.env was kept: if a domain changed, change SHADE_API_URL, SHADE_ADMIN_URL and SHADE_ACCOUNT_URL in it too.')
}

/** `shade update`: the compose file, the Caddyfile and the image, from the new image; no secret is touched, but the stickiness policy file is made when it is missing. */
export function refresh(dir: string, image: string, deps: InstallDeps): void {
  const settingsFile = join(dir, '.env')
  if (!existsSync(settingsFile)) throw new Error(`${settingsFile} does not exist: set the server up with \`shade install\` first`)
  const settings = { ...readSettings(readFileSync(settingsFile, 'utf8')), image }
  folders(dir, deps)
  // The one secret a release can add: a server set up before the Caddyfile imported one gets it now, and never a new one after.
  if (!existsSync(join(dir, 'caddy', 'lb-cookie'))) put(dir, lbCookieFile(), deps)
  // The Caddyfile and `.env` go beside the live ones as Caddyfile.new and .env.new: `shade update` checks that Caddy loads
  // the first and moves it into place, and moves the second once the update succeeded, so `.env` names the image that runs.
  const beside = new Set(['caddy/Caddyfile', '.env'])
  for (const file of generatedFiles(settings, deps.deployDir)) put(dir, beside.has(file.path) ? { ...file, path: `${file.path}.new` } : file, deps)
  deps.out(`Wrote the compose file, the new Caddyfile and the new .env in ${dir} again, for ${image}.`)
}

export function main(argv: string[], deps: InstallDeps): number {
  try {
    const { values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        'api-domain': { type: 'string' },
        'admin-domain': { type: 'string' },
        'site-domain': { type: 'string' },
        'email': { type: 'string' },
        'image': { type: 'string' },
        'small': { type: 'boolean', default: false },
        'staging': { type: 'boolean', default: false },
        'acme-server': { type: 'string' },
        'flavour': { type: 'string' },
        'force': { type: 'boolean', default: false },
        'refresh': { type: 'boolean', default: false },
        'dir': { type: 'string', default: '/etc/shade' }
      }
    })
    const image = values.image?.trim()
    if (!image || /\s/.test(image)) throw new Error(`--image is required: the SHADE image to run\n${USAGE}`)
    if (values.refresh) {
      refresh(values.dir, image, deps)
      return 0
    }
    const api = parseDomain('--api-domain', values['api-domain'])
    if (!api) throw new Error(`--api-domain is required\n${USAGE}`)
    const admin = parseDomain('--admin-domain', values['admin-domain'])
    const site = parseDomain('--site-domain', values['site-domain'])
    if (site && (site === api || site === admin)) throw new Error('--site-domain must differ from the API\'s and the admin\'s domains')
    const email = values.email?.trim() ?? ''
    if (!EMAIL.test(email)) throw new Error(`--email is required: where Let's Encrypt writes about the certificates\n${USAGE}`)
    if (values.staging && values['acme-server']) throw new Error('Give --staging or --acme-server, not both')
    const caServer = values['acme-server'] ?? (values.staging ? LETS_ENCRYPT_STAGING : LETS_ENCRYPT)
    if (!ACME_SERVER.test(caServer)) throw new Error('--acme-server must be an https address (no quotes, braces or spaces)')
    const flavour = values.flavour?.trim() ?? ''
    if (flavour && !FLAVOUR_IDS.includes(flavour as FlavourId)) throw new Error(`--flavour must be one of ${FLAVOUR_IDS.join(', ')} (empty: the first run asks)\n${USAGE}`)
    install({
      dir: values.dir,
      force: values.force,
      image,
      profile: values.small ? 'small' : 'split',
      email,
      caServer,
      domains: { api, ...admin && admin !== api ? { admin } : {}, ...site ? { site } : {} },
      ...flavour ? { flavour } : {}
    }, deps)
    return 0
  } catch (error) {
    deps.out(error instanceof Error ? error.message : String(error))
    return 1
  }
}

// Run only when executed directly (the bundled console/install.mjs, as root in SHADE's image), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.getuid?.() !== 0) {
    console.error('install writes /etc/shade as root: run it through `shade install` or `shade update` on the server.')
    process.exitCode = 1
  } else {
    process.exitCode = main(process.argv.slice(2), {
      deployDir: process.env.SHADE_DEPLOY_DIR ?? new URL('../deploy', import.meta.url).pathname,
      chown: chownSync,
      out: line => console.info(line)
    })
  }
}
