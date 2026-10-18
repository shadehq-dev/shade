import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import type { Database } from '../../shade/platform/db'
import { createEditorAuth } from '../../shade/features/users/server/auth'
import { createVisitorAuth } from '../../shade/features/visitors/server/auth'

/*
 * Better Auth kept within bounds (decision 0069). Better Auth signs editors and visitors in; it never decides what
 * they may do, and SHADE uses only the parts of it that were reviewed: its core (email and password, sessions),
 * two-factor and passkeys. These tests fail when that changes without a review:
 * - the Better Auth plugins each instance loads are listed here exactly;
 * - the OIDC provider, MCP and device authorisation plugins are never loaded nor imported;
 * - only the users and visitors parts' auth files import Better Auth, and only what is listed below;
 * - Better Auth is pinned to one exact version everywhere, the version its advisories were last checked against.
 *
 * Changing any list here means updating decision 0069 (docs/decisions) in the same change, with the review: what the
 * plugin or import adds, and which of Better Auth's security advisories touch it.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** The plugins the editors' instance loads (shade/features/users/server/auth.ts), in order. */
const EDITOR_PLUGINS = ['two-factor', 'passkey', 'shade-sign-in']
/** The plugins the visitors' instance loads (shade/features/visitors/server/auth.ts): none, only Better Auth's core. */
const VISITOR_PLUGINS: string[] = []
/**
 * Never loaded (decision 0069): Better Auth's 2026 advisories were mostly in these (refresh-token replay, weak crypto
 * defaults, device approval by anyone). An identity provider for a client's own apps would use the OAuth 2.1 provider
 * plugin, with its own decision first.
 */
const NEVER = ['oidc-provider', 'mcp', 'device-authorization']

/** The version pinned in shade/package.json, and the one whose GitHub security advisories were checked (0069). */
const REVIEWED_VERSION = '1.7.6'

/**
 * Every import of Better Auth in SHADE's code, by file: the module and the names it takes. Only the users and visitors
 * parts' auth files: the editors' and visitors' server instances, and the admin's passkey client (the WebAuthn
 * ceremonies run in the browser).
 */
const ALLOWED_IMPORTS: Record<string, Record<string, string[]>> = {
  'shade/features/users/server/auth.ts': {
    '@better-auth/passkey': ['passkey'],
    'better-auth': ['betterAuth'],
    'better-auth/adapters/drizzle': ['drizzleAdapter'],
    'better-auth/api': ['APIError', 'createAuthMiddleware'],
    'better-auth/plugins': ['twoFactor']
  },
  'shade/features/visitors/server/auth.ts': {
    'better-auth': ['betterAuth'],
    'better-auth/adapters/drizzle': ['drizzleAdapter'],
    'better-auth/api': ['isAPIError']
  },
  'shade/features/users/admin/composables/usePasskeys.ts': {
    '@better-auth/passkey/client': ['passkeyClient'],
    'better-auth/client': ['createAuthClient']
  }
}

const isBetterAuth = (specifier: string) => /^(better-auth|@better-auth\/[^/]+)(\/|$)/.test(specifier)
const neverSpecifier = (specifier: string) => NEVER.some(name => specifier.split('/').includes(name))
const NEVER_NAMES = ['oidcProvider', 'mcp', 'deviceAuthorization']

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

const pluginIds = (auth: { options: { plugins?: { id: string }[] } }) => (auth.options.plugins ?? []).map(plugin => plugin.id)

describe('Better Auth kept within bounds (decision 0069)', () => {
  // Creating an instance reads no database; the tables are only touched by a request.
  const db = {} as Database
  const editors = createEditorAuth({ db, secret: 'x'.repeat(32), baseURL: 'https://cms.example.test' })
  const visitors = createVisitorAuth({ db, secret: 'x'.repeat(32), baseURL: 'https://cms.example.test', siteOrigin: async () => 'https://www.example.test', sendMail: async () => {} })

  it('loads exactly the reviewed plugins for editors and for visitors', () => {
    const update = 'A Better Auth plugin was added or removed. Review it, then update this list and decision 0069 (docs/decisions/0069-better-auth-within-bounds.md) in the same change.'
    expect(pluginIds(editors), update).toEqual(EDITOR_PLUGINS)
    expect(pluginIds(visitors), update).toEqual(VISITOR_PLUGINS)
  })

  it('never loads the OIDC provider, MCP or device authorisation plugins', () => {
    for (const id of [...pluginIds(editors), ...pluginIds(visitors), ...EDITOR_PLUGINS, ...VISITOR_PLUGINS]) {
      expect(NEVER, `${id} is never used (decision 0069)`).not.toContain(id)
    }
  })

  it('never imports the OIDC provider, MCP or device authorisation plugins anywhere', () => {
    const offending = Object.entries(betterAuthImports()).flatMap(([file, modules]) => Object.entries(modules)
      .filter(([module, names]) => neverSpecifier(module) || names.some(name => NEVER_NAMES.includes(name)))
      .map(([module, names]) => `${file}: ${module} { ${names.join(', ')} }`))
    expect(offending, 'These Better Auth plugins are never used (decision 0069).').toEqual([])
  })

  it('keeps Better Auth’s imports to the users and visitors parts’ auth files, and to what they import today', () => {
    expect(sorted(betterAuthImports()), [
      'Only the users and visitors parts\' auth files import Better Auth (decision 0069): everything else asks them',
      '(isAuthRefusal, resolveVisitorSession, …). Better Auth never decides permissions; SHADE\'s can(), roles and',
      'tokens do. A new import of Better Auth in these files is reviewed and listed here and in 0069.'
    ].join(' ')).toEqual(sorted(ALLOWED_IMPORTS))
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
      `Better Auth stays pinned to exactly ${REVIEWED_VERSION} (decision 0069). For another version, check Better Auth's GitHub`,
      'security advisories against it and the plugins in use, record the check in 0069 and the release notes, then change',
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

  it('tell Better Auth’s modules and the plugins it never uses from others', () => {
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
