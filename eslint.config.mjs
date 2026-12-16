// @ts-check
// Lints everything outside apps/admin (which has its own Nuxt-aware config). Same style as the admin, plus the
// folder rules of decision 0003 (browser parts never reach server code), decision 0011 (core never
// names a module: scripts/installed-module-names.mjs) and decision 0007 (only the API's Redis driver imports a Redis client).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConfigForNuxt } from '@nuxt/eslint-config/flat'
import { importExtensionsPlugin } from './scripts/import-extensions.mjs'
import { installedModuleNamesPlugin } from './scripts/installed-module-names.mjs'

/**
 * The ignore globs of the closest `.gitmodules` above this repository. The gitignore part of Nuxt's config
 * (eslint-config-flat-gitignore) looks for one upward when the repository has none, and ignores its submodules' paths
 * as if they were this repository's. In the SHADE workspace that is the workspace's, whose `shade/` and `docs/` are
 * folders here too: `shade/**` left all of core's code unlinted. This repository has no submodules, so none apply.
 */
function outerSubmoduleGlobs() {
  const here = dirname(fileURLToPath(import.meta.url))
  if (existsSync(join(here, '.gitmodules'))) return new Set()
  for (let dir = dirname(here); dir !== dirname(dir); dir = dirname(dir)) {
    const file = join(dir, '.gitmodules')
    if (existsSync(file)) return new Set([...readFileSync(file, 'utf8').matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map(match => `${match[1]}/**`))
  }
  return new Set()
}
const OUTER_SUBMODULES = outerSubmoduleGlobs()

const SERVER_ONLY = ['drizzle-orm', 'drizzle-orm/*', 'postgres', 'sharp', '@modelcontextprotocol/*', 'node:*']
const SERVER_PARTS = ['**/server', '**/server/**', '**/kernel/db', '**/kernel/db/**']

/** Code inside shade/ never imports the package's own entry points. */
const INSIDE = { group: ['@shadestack/core/*'], message: 'Inside shade/, import the defining file by relative path.' }
/** Core's code never imports its fixture modules; only tests use them. */
const TESTS = '**/*.test.ts'
/** Tests and their helpers live in each package's `test/` folder (engineering-principles.md). */
const TEST_FOLDERS = ['shade/test/**', 'shade/module-sdk/test/**']
const NO_PLUGINS = { regex: 'testing/fixtures/modules/', message: 'Core never imports a plugin; its fixture plugins are for tests (decision 0011).' }
/*
 * The website editor's engine is the website module's (decision 0012 point 31): core, its tests and the module SDK
 * never import it. Its packages are shade-frontend's (decision 0016 point 12).
 */
const NO_ENGINE = {
  regex: '^@shadestack/(tree|styles|expressions|render|interactions|a11y)($|/)',
  message: 'Core and the plugin SDK never import the website editor’s engine packages; they are the website plugin’s (decision 0012 point 31).'
}
/*
 * Modules reach SHADE only through its module SDK package, `@shadestack/module-sdk/*` (decisions 0011, 0012), as they do
 * from their own repositories: no relative import leaves the module's folder, and no other SHADE package is used.
 * DEEP is for files in a part folder (server/, shared/, admin/, site/), ROOT for the manifest and its test.
 */
const sdkOnly = levels => ({
  regex: `^(([.][.]/){${levels}}|@shadestack/core($|/))`,
  message: 'Modules use SHADE only through @shadestack/module-sdk, never a path out of their own folder (decision 0011).'
})
const SDK_DEEP = sdkOnly(2)
const SDK_ROOT = sdkOnly(1)

const SHARED_RULE = {
  group: ['**/server', '**/server/**', '**/admin', '**/admin/**', '**/site', '**/site/**', ...SERVER_ONLY],
  message: 'shared/ is browser-safe: types and input schemas only (decision 0003).'
}
const BROWSER_RULE = {
  group: [...SERVER_PARTS, ...SERVER_ONLY],
  message: 'admin/ and site/ run in the browser or the site build: no server code (decision 0003). Use shared/ or the API.'
}

/*
 * Redis is reached only through the ports on the service context (decision 0007 point 3): its client, `ioredis`, is
 * imported only by the API's driver (`apps/api/src/redis/`), never by core, modules, sites, scripts or tests.
 */
const NO_REDIS = {
  group: ['ioredis', 'ioredis/*'],
  message: 'Only apps/api/src/redis/ imports a Redis client; everything else uses the ports on the service context (decision 0007).'
}

// A later `no-restricted-imports` replaces an earlier one for the same file, so each group lists all its patterns
// (and every group keeps Redis's client out).
const restrict = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns: [...patterns, NO_REDIS] }] })

/*
 * Type-aware rules (engineering-principles.md, "Type safety"): nothing typed `any` flows on unchecked, and no promise is
 * left unhandled. They need each file's TypeScript project, so they run on the TypeScript files a package's tsconfig
 * holds; the browser parts of features (typechecked by the admin's Nuxt project) and the scripts outside any tsconfig
 * are left out.
 */
const TYPED_FILES = ['shade/**/*.ts', 'apps/api/**/*.ts', 'packages/*/src/**/*.ts', 'packages/*/test/**/*.ts', 'e2e/*.ts', 'e2e/tests/**/*.ts']
const UNTYPED_FILES = [
  'shade/features/*/admin/**', 'shade/modules/*/*/admin/**', 'shade/business/*/admin/**', 'shade/modules/content/fields/*/admin/**', 'shade/test/features/*/admin/**', 'shade/test/modules/*/*/admin/**', 'shade/test/business/*/admin/**', 'shade/test/modules/content/fields/*/admin/**',
  'shade/test/testing/fixtures/modules/*/site/**', 'shade/module-sdk/site.ts'
]
const typeAware = [{
  files: TYPED_FILES,
  ignores: UNTYPED_FILES,
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: dirname(fileURLToPath(import.meta.url)) } },
  rules: {
    '@typescript-eslint/no-unsafe-assignment': 'error',
    '@typescript-eslint/no-unsafe-member-access': 'error',
    '@typescript-eslint/no-unsafe-call': 'error',
    '@typescript-eslint/no-unsafe-return': 'error',
    '@typescript-eslint/no-unsafe-argument': 'error',
    '@typescript-eslint/no-floating-promises': 'error'
  }
}, {
  // Tests read what they check from responses, mocks and JSON as they are; a promise left floating is still refused.
  files: ['**/test/**/*.ts', 'e2e/**/*.ts'],
  rules: {
    '@typescript-eslint/no-unsafe-assignment': 'off',
    '@typescript-eslint/no-unsafe-member-access': 'off',
    '@typescript-eslint/no-unsafe-call': 'off',
    '@typescript-eslint/no-unsafe-return': 'off',
    '@typescript-eslint/no-unsafe-argument': 'off'
  }
}]

export default createConfigForNuxt({
  features: {
    stylistic: { commaDangle: 'never', braceStyle: '1tbs' }
  }
}).append(
  {
    ignores: ['apps/admin/**', '**/.astro/**', '**/dist/**', '**/.output/**', '**/node_modules/**',
      'e2e/playwright-report/**', 'e2e/test-results/**', 'e2e/.data/**', '**/migrations/**']
  },
  {
    plugins: { shade: { rules: { ...installedModuleNamesPlugin.rules, ...importExtensionsPlugin.rules } } },
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }],
      'shade/no-installed-module-names': 'error'
    }
  },
  {
    // Node runs the TypeScript source in development and resolves no extensionless path (scripts/import-extensions.mjs).
    files: ['**/*.ts', '**/*.tsx'],
    rules: { 'shade/import-extensions': 'error' }
  },
  // Everywhere first; the groups below each repeat it with their own patterns.
  { rules: restrict() },
  {
    // The rule itself names them; a module repository's own files are its to name; so are the performance measurement's, which installs the official modules to measure an instance with them.
    files: ['scripts/installed-module-names.mjs', 'scripts/load/seed.ts', 'scripts/load/perf-run.ts', 'scripts/load/perf-load.ts', 'scripts/load/perf.mjs', 'scripts/load/pg-valkey.mjs', 'scripts/load/pg-valkey-load.ts'],
    rules: { 'shade/no-installed-module-names': 'off' }
  },
  {
    // Page files are named after their route, as in the app's own pages/ folder.
    files: ['shade/features/*/admin/pages/**/*.vue', 'shade/modules/*/*/admin/pages/**/*.vue', 'shade/business/*/admin/pages/**/*.vue'],
    rules: { 'vue/multi-word-component-names': 'off' }
  },
  {
    files: ['shade/**'],
    rules: restrict(INSIDE, NO_ENGINE)
  },
  {
    files: ['shade/features/**', 'shade/modules/**', 'shade/business/**', 'shade/modules/content/fields/**'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS)
  },
  {
    files: ['shade/features/*/shared/**', 'shade/modules/*/*/shared/**', 'shade/business/*/shared/**', 'shade/modules/content/fields/*/shared.ts', 'shade/modules/content/fields/shared.ts', 'shade/modules/content/fields/types.ts', 'shade/modules/content/fields/base.ts', 'shade/module-sdk/shared.ts'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS, SHARED_RULE)
  },
  {
    files: ['shade/features/*/admin/**', 'shade/modules/*/*/admin/**', 'shade/business/*/admin/**', 'shade/modules/content/fields/*/admin/**', 'shade/module-sdk/site.ts'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS, BROWSER_RULE)
  },
  {
    files: ['shade/module-sdk/**'],
    ignores: ['shade/module-sdk/shared.ts', 'shade/module-sdk/site.ts', TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS)
  },
  // Tests may load the fixture modules (that is what they are for); everything else about their part still holds.
  { files: TEST_FOLDERS, rules: restrict(INSIDE, NO_ENGINE) },
  { files: ['shade/test/features/*/shared/**/*.test.ts', 'shade/test/modules/*/*/shared/**/*.test.ts', 'shade/test/business/*/shared/**/*.test.ts'], rules: restrict(INSIDE, NO_ENGINE, SHARED_RULE) },
  { files: ['shade/test/features/*/admin/**/*.test.ts', 'shade/test/modules/*/*/admin/**/*.test.ts', 'shade/test/business/*/admin/**/*.test.ts', 'shade/test/fields/*/admin/**/*.test.ts'], rules: restrict(INSIDE, NO_ENGINE, BROWSER_RULE) },
  // Core's fixture modules are written like any module: only the SDK, and the browser parts' own rules on top.
  { files: ['shade/test/testing/fixtures/modules/*/*.ts'], rules: restrict(INSIDE, SDK_ROOT) },
  { files: ['shade/test/testing/fixtures/modules/*/server/**'], rules: restrict(INSIDE, SDK_DEEP) },
  { files: ['shade/test/testing/fixtures/modules/*/shared/**'], rules: restrict(INSIDE, SDK_DEEP, SHARED_RULE) },
  { files: ['shade/test/testing/fixtures/modules/*/admin/**', 'shade/test/testing/fixtures/modules/*/site/**'], rules: restrict(INSIDE, SDK_DEEP, BROWSER_RULE) },
  // The API's sources never import the test-only entry points: `@shadestack/core/testing` carries what only tests use
  // (tables for fixtures, test clocks, switches set by hand), `/db/testing` the test databases (step 4, batch C3).
  {
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/redis/**'],
    rules: restrict({ group: ['@shadestack/core/testing', '@shadestack/core/db/testing'], message: 'Test-only entry points: production code never imports them.' })
  },
  // Browser tests run on several servers at once: each spec takes `test` from e2e/test.ts, which picks its worker's.
  {
    files: ['e2e/tests/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: '@playwright/test', message: 'Import from ../test: it points each worker at its own server (e2e/servers.ts).' }], patterns: [NO_REDIS] }]
    }
  },
  // The Redis driver: the one place that imports Redis's client (decision 0007 point 3), and its tests: the test Redis
  // helper and the test of the messages between containers connect to the real one.
  { files: ['apps/api/src/redis/**', 'apps/api/test/redis/**', 'apps/api/test/testing/redis.ts', 'apps/api/test/bootstrap/runtime.messages.test.ts'], rules: { 'no-restricted-imports': 'off' } },
  ...typeAware
).override('gitignore', config => ({ ...config, ignores: (config.ignores ?? []).filter(glob => !OUTER_SUBMODULES.has(glob)) }))
