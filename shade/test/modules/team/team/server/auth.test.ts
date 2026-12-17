import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../../../../../kernel/db/index.ts'
import { teamBetterAuth } from '../../../../../modules/team/team/server/auth.ts'
import { accountBetterAuth } from '../../../../../modules/accounts/accounts/server/auth.ts'

/*
 * Better Auth kept within bounds (decision 0009). Better Auth signs editors and visitors in; it never decides what
 * they may do, and SHADE uses only the parts of it that were reviewed: its core (email and password, sessions),
 * two-factor and passkeys. These tests fail when that changes without a review:
 * - the Better Auth plugins each instance loads are listed here exactly;
 * - the OIDC provider, MCP and device authorisation modules are never loaded nor imported;
 * - only the team and team members parts' auth files import Better Auth, and only what is listed below;
 * - Better Auth is pinned to one exact version everywhere, the version its advisories were last checked against;
 * - the core options the advisory check relied on stay as they were (no social sign-in, cookie cache, secondary
 *   storage or account linking; rate-limit records never in the database; sign-up off for editors; visitors confirm
 *   their address with the link and the password, a reset ends every session, and Better Auth's reset redirect, which
 *   would put the token in a query string, is refused);
 * - decision 0009 names every module, import and option listed here, and the reviewed version, so none of them changes
 *   without the record.
 *
 * Changing any list here means updating decision 0009 (docs/decisions) in the same change, with the review: what the
 * module or import adds, and which of Better Auth's security advisories touch it.
 */

const ROOT = fileURLToPath(new URL('../../../../../..', import.meta.url))
const DECISION = 'docs/decisions/0009-signing-in.md'
const CHECKS = 'shade/modules/team/team/README.md'

/** The modules the editors' instance loads (shade/modules/team/team/server/auth.ts), in order. */
const EDITOR_PLUGINS = ['two-factor', 'passkey', 'generic-oauth', 'shade-sign-in']
/** The modules the visitors' instance loads (shade/modules/accounts/accounts/server/auth.ts): none, only Better Auth's core. */
const VISITOR_PLUGINS: string[] = []
/**
 * Never loaded (decision 0009): Better Auth's 2026 advisories were mostly in these (refresh-token replay, weak crypto
 * defaults, device approval by anyone). An identity provider for a client's own apps would use the OAuth 2.1 provider
 * module, with its own decision first.
 */
const NEVER = ['oidc-provider', 'mcp', 'device-authorization']

/** The core options the advisory check relied on, as Better Auth keeps them on `auth.options`. */
interface CoreOptions {
  socialProviders?: Record<string, unknown>
  session?: { cookieCache?: { enabled?: boolean } }
  secondaryStorage?: unknown
  rateLimit?: { enabled?: boolean, storage?: string }
  account?: { accountLinking?: unknown, updateAccountOnSignIn?: boolean }
  teamMember?: { changeEmail?: { enabled?: boolean } }
  disabledPaths?: string[]
  emailAndPassword?: { disableSignUp?: boolean, requireEmailVerification?: boolean, revokeSessionsOnPasswordReset?: boolean, onPasswordReset?: unknown }
  emailVerification?: { autoSignInAfterVerification?: boolean, beforeEmailVerification?: unknown }
  hooks?: { before?: unknown }
  /** The visitors' cookie domain (plan FK1): Better Auth's cross-subdomain cookies, only when the operator names one. */
  advanced?: { crossSubDomainCookies?: { enabled?: boolean, domain?: string } }
}

/** The version pinned in shade/package.json, and the one whose GitHub security advisories were checked (0009). */
const REVIEWED_VERSION = '1.7.26'

/**
 * Every import of Better Auth in SHADE's code, by file: the module and the names it takes. Only the team and team members
 * parts' auth files: the editors' and visitors' server instances, and the admin's passkey client (the WebAuthn
 * ceremonies run in the browser).
 */
const ALLOWED_IMPORTS: Record<string, Record<string, string[]>> = {
  'shade/modules/team/team/server/auth.ts': {
    '@better-auth/passkey': ['passkey'],
    'better-auth': ['Auth', 'BetterAuthOptions', 'BetterAuthPlugin', 'betterAuth'],
    'better-auth/adapters/drizzle': ['drizzleAdapter'],
    'better-auth/api': ['APIError', 'createAuthMiddleware'],
    // Two-factor values encrypted again when APP_SECRET is rotated (decision 0007 point 12).
    'better-auth/crypto': ['SecretConfig', 'symmetricDecrypt', 'symmetricEncrypt'],
    'better-auth/plugins': ['twoFactor'],
    // The team's identity providers (decision 0009 point 10).
    'better-auth/plugins/generic-oauth': ['GenericOAuthConfig', 'genericOAuth', 'keycloak', 'microsoftEntraId']
  },
  // Its test writes values as Better Auth did before versions, and reads them back.
  'shade/test/modules/team/team/server/secrets-rotation.test.ts': {
    'better-auth/crypto': ['symmetricDecrypt', 'symmetricEncrypt']
  },
  'shade/modules/accounts/accounts/server/auth.ts': {
    'better-auth': ['betterAuth'],
    'better-auth/adapters/drizzle': ['drizzleAdapter'],
    'better-auth/api': ['APIError', 'createAuthMiddleware', 'isAPIError'],
    'better-auth/crypto': ['verifyJWT']
  },
  'shade/modules/team/team/admin/composables/usePasskeys.ts': {
    '@better-auth/passkey/client': ['passkeyClient'],
    'better-auth/client': ['createAuthClient']
  },
  // Only to replace Better Auth's broadcast channel with one that never writes to localStorage (decision 0010 point 14).
  'shade/modules/team/team/admin/utils/auth-storage.ts': {
    'better-auth/client': ['kBroadcastChannel']
  },
  // Its test drives Better Auth's real broadcast channel to prove the guard swallows the write.
  'shade/test/modules/team/team/admin/utils/auth-storage.test.ts': {
    'better-auth/client': ['getGlobalBroadcastChannel', 'kBroadcastChannel']
  }
}

const isBetterAuth = (specifier: string) => /^(better-auth|@better-auth\/[^/]+)(\/|$)/.test(specifier)
const neverSpecifier = (specifier: string) => NEVER.some(name => specifier.split('/').includes(name))
const NEVER_NAMES = ['oidcProvider', 'mcp', 'deviceAuthorization']

/** Better Auth's tables, the team's and the team members' (its copy of each account among them). */
const BETTER_AUTH_TABLES = ['teamCredentials', 'teamPasskeys', 'teamSessions', 'teamTwoFactors', 'teamLogins', 'teamVerifications', 'userAccounts', 'userLogins', 'userSessions', 'userVerifications']
/** The files that use them: Better Auth itself (auth.ts) and SHADE's reads and writes of them (auth-store.ts), per part. */
const AUTH_MODULES = ['shade/modules/team/team/server/auth.ts', 'shade/modules/team/team/server/auth-store.ts', 'shade/modules/accounts/accounts/server/auth.ts', 'shade/modules/accounts/accounts/server/auth-store.ts']

/** Folders that hold SHADE's code: core, the apps, the framework packages, the browser tests and these scripts. */
const CODE_FOLDERS = ['shade', 'apps', 'packages', 'e2e', 'scripts']
const SKIPPED = new Set(['node_modules', 'dist', '.output', '.nuxt', '.data', '.astro', 'playwright-report', 'test-results', 'migrations'])
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs|vue|astro|svelte)$/

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (!SKIPPED.has(name)) walk(path, out)
    } else if (SOURCE.test(name)) {
      out.push(relative(ROOT, path).split(sep).join('/'))
    }
  }
  return out
}

/** The script in a file: itself, or a Vue, Svelte or Astro file's `<script>` blocks and frontmatter. */
function scriptOf(file: string, text: string): string {
  if (!/\.(vue|astro|svelte)$/.test(file)) return text
  const parts: string[] = []
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (file.endsWith('.astro') && front) parts.push(front[1]!)
  for (const match of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) parts.push(match[1]!)
  return parts.join('\n')
}

export interface ModuleUse {
  specifier: string
  /** Names imported or re-exported; `*` for a namespace or a whole-module re-export, `default`, or `import()`/`require()`. */
  names: string[]
}

/** Every module a source uses: imports, re-exports, `import()` and `require()` with a literal, and `import x = require()`. */
export function modulesIn(source: string): ModuleUse[] {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
  const found: ModuleUse[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const names: string[] = []
      if (clause?.name) names.push('default')
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) names.push('*')
        else names.push(...clause.namedBindings.elements.map(element => (element.propertyName ?? element.name).text))
      }
      found.push({ specifier: node.moduleSpecifier.text, names })
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const names = node.exportClause && ts.isNamedExports(node.exportClause)
        ? node.exportClause.elements.map(element => (element.propertyName ?? element.name).text)
        : ['*']
      found.push({ specifier: node.moduleSpecifier.text, names })
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      found.push({ specifier: node.moduleReference.expression.text, names: ['*'] })
    } else if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      found.push({ specifier: node.arguments[0].text, names: ['*'] })
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      found.push({ specifier: node.argument.literal.text, names: ['*'] })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** Better Auth's imports in SHADE's code, by file, module and name, as `ALLOWED_IMPORTS` lists them. */
function betterAuthImports(): Record<string, Record<string, string[]>> {
  const found: Record<string, Record<string, string[]>> = {}
  for (const folder of CODE_FOLDERS) {
    if (!existsSync(join(ROOT, folder))) continue
    for (const file of walk(join(ROOT, folder), [])) {
      for (const use of modulesIn(scriptOf(file, readFileSync(join(ROOT, file), 'utf8')))) {
        if (!isBetterAuth(use.specifier)) continue
        const modules = found[file] ??= {}
        modules[use.specifier] = [...new Set([...(modules[use.specifier] ?? []), ...use.names])].sort()
      }
    }
  }
  return found
}

const sorted = (imports: Record<string, Record<string, string[]>>) => Object.fromEntries(Object.entries(imports).sort()
  .map(([file, modules]) => [file, Object.fromEntries(Object.entries(modules).sort().map(([module, names]) => [module, [...names].sort()]))]))

// The team members' instance loads none, so its options type has no `plugins` at all.
const moduleIds = (auth: { options: object }) => ((auth.options as { plugins?: { id: string }[] }).plugins ?? []).map(plugin => plugin.id)

/** The passkey module's options the advisory check relied on (GHSA-gv75-j3v8-3crm). */
interface PasskeyOptions {
  origin?: string | null
  rpID?: string
  authenticatorSelection?: { userVerification?: string }
}

describe('Better Auth kept within bounds (decision 0009)', () => {
  // Every source file is parsed once, for both tests that read the imports; on a busy machine that takes longer than a
  // test's five seconds, so it has its own time.
  let imports: Record<string, Record<string, string[]>> = {}
  beforeAll(() => {
    imports = betterAuthImports()
  }, 60_000)

  // Creating an instance reads no database; the tables are only touched by a request.
  const db = {} as Database
  const editors = teamBetterAuth({ db, secret: 'x'.repeat(32), baseURL: 'https://admin.example.test' })
  const visitors = accountBetterAuth({ db, secret: 'x'.repeat(32), baseURL: 'https://admin.example.test', siteOrigin: async () => 'https://www.example.test', sendMail: async () => {} })

  it('loads exactly the reviewed plugins for editors and for visitors', () => {
    const update = 'A Better Auth plugin was added or removed. Review it, then update this list and decision 0009 (docs/decisions/0009-signing-in.md) in the same change.'
    expect(moduleIds(editors), update).toEqual(EDITOR_PLUGINS)
    expect(moduleIds(visitors), update).toEqual(VISITOR_PLUGINS)
  })

  it('never loads the OIDC provider, MCP or device authorisation modules', () => {
    for (const id of [...moduleIds(editors), ...moduleIds(visitors), ...EDITOR_PLUGINS, ...VISITOR_PLUGINS]) {
      expect(NEVER, `${id} is never used (decision 0009)`).not.toContain(id)
    }
  })

  it('never imports the OIDC provider, MCP or device authorisation plugins anywhere', () => {
    const offending = Object.entries(imports).flatMap(([file, modules]) => Object.entries(modules)
      .filter(([module, names]) => neverSpecifier(module) || names.some(name => NEVER_NAMES.includes(name)))
      .map(([module, names]) => `${file}: ${module} { ${names.join(', ')} }`))
    expect(offending, 'These Better Auth plugins are never used (decision 0009).').toEqual([])
  })

  it('keeps Better Auth’s imports to the team and teamMembers parts’ auth files, and to what they import today', () => {
    expect(sorted(imports), [
      'Only the team and teamMembers parts\' auth files import Better Auth (decision 0009): everything else asks them',
      '(isAuthRefusal, resolveUserSession, …). Better Auth never decides permissions; SHADE\'s can(), roles and',
      'tokens do. A new import of Better Auth in these files is reviewed and listed here and in 0009.'
    ].join(' ')).toEqual(sorted(ALLOWED_IMPORTS))
  })

  it('keeps SHADE\'s own use of Better Auth\'s tables to each part\'s auth.ts and auth-store.ts (batch AU1)', () => {
    const offending: string[] = []
    for (const file of walk(join(ROOT, 'shade'), []).filter(path => !path.includes('/test/') && !path.endsWith('.sql.ts') && path !== 'shade/exports/tables-all.ts')) {
      if (AUTH_MODULES.includes(file)) continue
      for (const match of readFileSync(join(ROOT, file), 'utf8').matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'[^']*\.sql\.ts'/g)) {
        const names = match[1]!.split(',').map(name => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!)
        for (const name of names.filter(name => BETTER_AUTH_TABLES.includes(name))) offending.push(`${file}: ${name}`)
      }
    }
    expect(offending, 'Only the team and teamMembers parts\' auth.ts (Better Auth itself) and auth-store.ts use Better Auth\'s tables (decision 0009): everything else asks auth-store.ts, so replacing Better Auth touches those files and one migration.').toEqual([])
  })

  it('keeps the core options the advisory check relied on', () => {
    const update = [
      'A security-relevant Better Auth option changed. Its advisories were checked against these options (decision 0009:',
      'GHSA-xg6x-h9c9-2m83 and GHSA-fvxx-76fc-893x cookie cache, GHSA-g38m-r43w-p2q7, GHSA-965c-763c-88jm and GHSA-9hm7-xhfp-cx58',
      'social sign-in, GHSA-2vg6-77g8-24mp secondary storage, GHSA-44jh-23m7-hpcf rate limits in the database, GHSA-hwq2-v29r-p69r',
      'changing the address, GHSA-gv75-j3v8-3crm the passkey origin, pre-account hijacking for visitors). Review the',
      'change against them, then update this test and 0009 in the same change.'
    ].join(' ')
    for (const [who, auth] of [['editors', editors], ['visitors', visitors]] as const) {
      const options = auth.options as CoreOptions
      expect(Object.keys(options.socialProviders ?? {}), `${who}: social sign-in. ${update}`).toEqual([])
      expect(options.session?.cookieCache?.enabled ?? false, `${who}: the session cookie cache. ${update}`).toBe(false)
      expect(options.secondaryStorage, `${who}: secondary storage. ${update}`).toBeUndefined()
      expect(options.rateLimit?.storage ?? 'memory', `${who}: rate-limit records. ${update}`).not.toBe('database')
    }
    // Visitors link nothing; the team links an identity provider's account only by an address SHADE's rule proved,
    // trusting no provider by name, never to another address, and keeps none of its tokens (decision 0009 point 10).
    expect((visitors.options as CoreOptions).account?.accountLinking, `visitors: account linking. ${update}`).toBeUndefined()
    expect((editors.options as CoreOptions).account, `editors: account linking. ${update}`).toMatchObject({
      accountLinking: { enabled: true, trustedProviders: [], requireLocalEmailVerified: false, allowDifferentEmails: false, updateUserInfoOnLink: false },
      updateAccountOnSignIn: false
    })
    for (const [who, auth] of [['editors', editors], ['visitors', visitors]] as const) {
      const options = auth.options as CoreOptions
      expect(options.teamMember?.changeEmail?.enabled ?? false, `${who}: changing the address (GHSA-hwq2-v29r-p69r). ${update}`).toBe(false)
    }
    // The passkey ceremonies are checked against the admin's own origin, never the request's, and the authenticator's
    // team member verification is not promised (the check up to 1.7.15 never enforced "required": GHSA-gv75-j3v8-3crm).
    const passkeyPlugin = (editors.options.plugins ?? []).find(plugin => plugin.id === 'passkey') as { options?: PasskeyOptions } | undefined
    expect(passkeyPlugin?.options, `editors: the passkey options. ${update}`).toMatchObject({ origin: 'https://admin.example.test', rpID: 'admin.example.test' })
    expect(passkeyPlugin?.options?.authenticatorSelection?.userVerification ?? 'preferred', `editors: passkey teamMember verification. ${update}`).not.toBe('required')
    const editorOptions = editors.options as CoreOptions
    expect(editorOptions.emailAndPassword?.disableSignUp, `editors: sign-up. ${update}`).toBe(true)
    const visitorOptions = visitors.options as CoreOptions
    expect(visitorOptions.rateLimit?.enabled, `visitors: SHADE's limiter is the only one. ${update}`).toBe(false)
    expect(visitorOptions.emailAndPassword, `visitors: confirmed addresses, resets that confirm and end every session. ${update}`)
      .toMatchObject({ requireEmailVerification: true, revokeSessionsOnPasswordReset: true })
    expect(typeof visitorOptions.emailAndPassword?.onPasswordReset, `visitors: a reset confirms the address. ${update}`).toBe('function')
    expect(visitorOptions.disabledPaths, `visitors: following the link alone never confirms. ${update}`).toEqual(['/verify-email'])
    // The visitors' cookie is the team member address's host only, unless the operator names a parent domain (plan FK1);
    // never Better Auth's guess of a root domain.
    expect(visitorOptions.advanced?.crossSubDomainCookies, `visitors: the cookie's domain. ${update}`).toBeUndefined()
    const shared = accountBetterAuth({ db, secret: 'x'.repeat(32), baseURL: 'https://api.example.test', cookieDomain: 'example.test', siteOrigin: async () => 'https://www.example.test', sendMail: async () => {} })
    expect((shared.options as CoreOptions).advanced?.crossSubDomainCookies, `visitors: the cookie's domain. ${update}`).toEqual({ enabled: true, domain: 'example.test' })
    expect(visitorOptions.emailVerification, `visitors: confirming never signs in by itself. ${update}`).toMatchObject({ autoSignInAfterVerification: false })
    expect(typeof visitorOptions.emailVerification?.beforeEmailVerification, `visitors: Better Auth's own link refused. ${update}`).toBe('function')
    expect(typeof visitorOptions.hooks?.before, `visitors: Better Auth's reset redirect (the token in a query string) refused. ${update}`).toBe('function')
  })

  it('holds every identity provider to the reviewed options (decision 0009 point 10)', () => {
    const withProviders = teamBetterAuth({
      db,
      secret: 'x'.repeat(32),
      baseURL: 'https://admin.example.test',
      oidc: {
        providers: [
          { id: 'microsoft', clientId: 'ms', clientSecret: 's', tenantId: '0d9c3c1e-6a3b-4f7e-9c51-2f1c7a4b8e90' },
          { id: 'google', clientId: 'g', clientSecret: 's' },
          { id: 'keycloak', clientId: 'kc', clientSecret: 's', issuer: 'https://login.example.test/realms/team' }
        ],
        domains: ['example.test'],
        required: false
      }
    })
    const plugin = (withProviders.options.plugins ?? []).find(candidate => candidate.id === 'generic-oauth') as { options?: { config?: Record<string, unknown>[] } } | undefined
    const configs = plugin?.options?.config ?? []
    expect(configs.map(config => config.providerId)).toEqual(['microsoft', 'google', 'keycloak'])
    for (const config of configs) {
      const id = String(config.providerId)
      // The ID token is always verified; nobody is created; signing out leaves the provider; no refresh token.
      expect(config, id).toMatchObject({ requireIdTokenVerification: true, disableSignUp: true, disableProviderLogout: true, overrideUserInfo: false, scopes: ['openid', 'email', 'profile'] })
      expect(config.pkce ?? true, `${id}: PKCE`).toBe(true)
      expect(config.disableIdTokenNonceBinding ?? false, `${id}: the nonce`).toBe(false)
      expect(config.allowIdpInitiated ?? false, `${id}: sign-ins the provider starts`).toBe(false)
      expect(typeof config.discoveryUrl, `${id}: discovery`).toBe('string')
    }
    expect(configs[0]!.discoveryUrl).toBe('https://login.microsoftonline.com/0d9c3c1e-6a3b-4f7e-9c51-2f1c7a4b8e90/v2.0/.well-known/openid-configuration')
    // No call to Microsoft Graph: the ID token's claims only.
    expect(configs[0]!.userInfoUrl).toBeUndefined()
    expect(configs[2]!.discoveryUrl).toBe('https://login.example.test/realms/team/.well-known/openid-configuration')
  })

  it('has decision 0009 name every plugin and every file that imports Better Auth, and the team README the reviewed version', () => {
    const record = readFileSync(join(ROOT, DECISION), 'utf8')
    const missing = [
      ...[...EDITOR_PLUGINS, ...VISITOR_PLUGINS, ...NEVER].filter(id => !record.includes(`\`${id}\``)).map(id => `the module \`${id}\``),
      ...Object.keys(ALLOWED_IMPORTS).filter(file => !record.includes(`\`${file}\``)).map(file => `the file \`${file}\``),
      ...Object.values(ALLOWED_IMPORTS).flatMap(modules => Object.keys(modules)).filter(module => !record.includes(`\`${module}\``)).map(module => `the module \`${module}\``)
    ]
    expect(missing, `${DECISION} must name these (in backticks): update it with the review in the same change.`).toEqual([])
    // The advisory check is kept in the team README (decision 0009 point 6): its section "## The advisory check" has
    // one "### <date>: <version>" per check, newest last, each with "Against `<version>`". The last one counts.
    const check = readFileSync(join(ROOT, CHECKS), 'utf8').split(/^## /m).find(section => section.startsWith('The advisory check'))
    expect(check, `${CHECKS} has no section "The advisory check"`).toBeTruthy()
    const latest = [...(check ?? '').matchAll(/^Against `?(\d+\.\d+\.\d+[^`\s,]*)`?[ ,]/gm)].map(match => match[1]!).at(-1)
    expect(latest,
      `${CHECKS}'s advisory check is not for ${REVIEWED_VERSION}: check Better Auth's advisories for it and add the check there, newest last.`).toBe(REVIEWED_VERSION)
  })

  it('pins Better Auth to one exact version everywhere, the one its advisories were checked against', () => {
    const manifests = CODE_FOLDERS.flatMap(folder => existsSync(join(ROOT, folder)) ? walkManifests(join(ROOT, folder)) : [])
    manifests.push('package.json')
    const ranges: string[] = []
    for (const file of manifests) {
      const manifest = JSON.parse(readFileSync(join(ROOT, file), 'utf8')) as Record<string, Record<string, string> | undefined>
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const [name, range] of Object.entries(manifest[field] ?? {})) {
          if (isBetterAuth(name)) ranges.push(`${file} ${name}@${range}`)
        }
      }
    }
    expect(ranges.length, 'shade/package.json depends on Better Auth').toBeGreaterThan(0)
    const notExact = ranges.filter(entry => !entry.endsWith(`@${REVIEWED_VERSION}`))
    expect(notExact, [
      `Better Auth stays pinned to exactly ${REVIEWED_VERSION} (decision 0009). For another version, check Better Auth's GitHub`,
      'security advisories against it and the modules in use, record the check in 0009 and the release notes, then change',
      'REVIEWED_VERSION here.'
    ].join(' ')).toEqual([])

    // The lockfile resolves every Better Auth package to that version (its own utilities are versioned apart).
    const lock = readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8')
    const resolved = [...lock.matchAll(/^ {2}'?((?:@better-auth\/[a-z-]+)|better-auth)@(\d[^('\s:]*)/gm)]
      .filter(([, name]) => name !== '@better-auth/utils')
      .map(([, name, version]) => `${name}@${version}`)
    expect(resolved.length).toBeGreaterThan(0)
    expect([...new Set(resolved.filter(entry => !entry.endsWith(`@${REVIEWED_VERSION}`)))]).toEqual([])
  })
})

function walkManifests(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (!SKIPPED.has(name)) walkManifests(path, out)
    } else if (name === 'package.json') {
      out.push(relative(ROOT, path).split(sep).join('/'))
    }
  }
  return out
}

describe('the Better Auth checks', () => {
  it('read every way of using a module, with the names taken', () => {
    const source = [
      'import { betterAuth } from \'better-auth\'',
      'import type { Session } from \'better-auth/types\'',
      'import { twoFactor as tf, oidcProvider } from \'better-auth/plugins\'',
      'import * as plugins from \'better-auth/plugins\'',
      'import ba from \'better-auth\'',
      'export { mcp } from \'better-auth/plugins\'',
      'export * from \'@better-auth/passkey\'',
      'const lazy = await import(\'better-auth/plugins/device-authorization\')',
      'const old = require(\'better-auth/api\')',
      'import fs = require(\'node:fs\')',
      'type T = import(\'@better-auth/sso\').SSOOptions',
      'const text = "import x from \'better-auth/plugins\'"'
    ].join('\n')
    expect(modulesIn(source)).toEqual([
      { specifier: 'better-auth', names: ['betterAuth'] },
      { specifier: 'better-auth/types', names: ['Session'] },
      { specifier: 'better-auth/plugins', names: ['twoFactor', 'oidcProvider'] },
      { specifier: 'better-auth/plugins', names: ['*'] },
      { specifier: 'better-auth', names: ['default'] },
      { specifier: 'better-auth/plugins', names: ['mcp'] },
      { specifier: '@better-auth/passkey', names: ['*'] },
      { specifier: 'better-auth/plugins/device-authorization', names: ['*'] },
      { specifier: 'better-auth/api', names: ['*'] },
      { specifier: 'node:fs', names: ['*'] },
      { specifier: '@better-auth/sso', names: ['*'] }
    ])
  })

  it('tell Better Auth’s modules and the modules it never uses from others', () => {
    expect(['better-auth', 'better-auth/api', '@better-auth/passkey/client', '@better-auth/oauth-provider'].every(isBetterAuth)).toBe(true)
    expect(['better-call', 'better-auth-ui', '@better-fetch/fetch', './better-auth', 'not-better-auth'].some(isBetterAuth)).toBe(false)
    expect(['better-auth/plugins/mcp', 'better-auth/plugins/oidc-provider', 'better-auth/plugins/device-authorization'].every(neverSpecifier)).toBe(true)
    expect(neverSpecifier('better-auth/plugins/two-factor')).toBe(false)
  })

  it('read the script of Vue and Astro files', () => {
    expect(modulesIn(scriptOf('a.vue', '<template><p>import x from \'better-auth\'</p></template>\n<script setup lang="ts">\nimport { createAuthClient } from \'better-auth/vue\'\n</script>')))
      .toEqual([{ specifier: 'better-auth/vue', names: ['createAuthClient'] }])
    expect(modulesIn(scriptOf('a.astro', '---\nimport { betterAuth } from \'better-auth\'\n---\n<p>hi</p>')))
      .toEqual([{ specifier: 'better-auth', names: ['betterAuth'] }])
  })
})
