// @ts-check
// Lints everything outside apps/admin (which has its own Nuxt-aware config). Same style as the admin, plus the
// folder rules of decision 0004 (browser parts never reach server code), decision 0007 (core never
// names a plugin: scripts/plugin-names.mjs) and decision 0003 (only the API's Redis driver imports a Redis client).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConfigForNuxt } from '@nuxt/eslint-config/flat'
import { importExtensionsPlugin } from './scripts/import-extensions.mjs'
import { pluginNamesPlugin } from './scripts/plugin-names.mjs'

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
/** Core's code never imports its fixture plugins; only tests use them. */
const TESTS = '**/*.test.ts'
/** Tests and their helpers live in each package's `test/` folder (engineering-principles.md). */
const TEST_FOLDERS = ['shade/test/**', 'shade/plugin-sdk/test/**']
const NO_PLUGINS = { regex: 'testing/fixtures/plugins/', message: 'Core never imports a plugin; its fixture plugins are for tests (decision 0007).' }
/*
 * The website editor's engine is the website plugin's (decision 0013 point 14): core, its tests and the plugin SDK
 * never import it. Its packages and the frontends' (packages/, e2e/) do, outside shade/.
 */
const NO_ENGINE = {
  regex: '^@shadestack/(tree|styles|expressions|render|interactions|a11y)($|/)',
  message: 'Core and the plugin SDK never import the website editor’s engine packages; they are the website plugin’s (decision 0013 point 14).'
}
/*
 * Plugins reach SHADE only through its plugin SDK package, `@shadestack/plugin-sdk/*` (decisions 0007, 0009), as they do
 * from their own repositories: no relative import leaves the plugin's folder, and no other SHADE package is used.
 * DEEP is for files in a part folder (server/, shared/, admin/, site/), ROOT for the manifest and its test.
 */
const sdkOnly = levels => ({
  regex: `^(([.][.]/){${levels}}|@shadestack/core($|/))`,
  message: 'Plugins use SHADE only through @shadestack/plugin-sdk, never a path out of their own folder (decision 0007).'
})
const SDK_DEEP = sdkOnly(2)
const SDK_ROOT = sdkOnly(1)

const SHARED_RULE = {
  group: ['**/server', '**/server/**', '**/admin', '**/admin/**', '**/site', '**/site/**', ...SERVER_ONLY],
  message: 'shared/ is browser-safe: types and input schemas only (decision 0004).'
}
const BROWSER_RULE = {
  group: [...SERVER_PARTS, ...SERVER_ONLY],
  message: 'admin/ and site/ run in the browser or the site build: no server code (decision 0004). Use shared/ or the API.'
}

/*
 * Redis is reached only through the ports on the service context (decision 0003 point 3): its client, `ioredis`, is
 * imported only by the API's driver (`apps/api/src/redis/`), never by core, plugins, sites, scripts or tests.
 */
const NO_REDIS = {
  group: ['ioredis', 'ioredis/*'],
  message: 'Only apps/api/src/redis/ imports a Redis client; everything else uses the ports on the service context (decision 0003).'
}

// A later `no-restricted-imports` replaces an earlier one for the same file, so each group lists all its patterns
// (and every group keeps Redis's client out).
const restrict = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns: [...patterns, NO_REDIS] }] })

/*
 * Type-aware rules (engineering-principles.md, "Type safety"): nothing typed `any` flows on unchecked, and no promise is
 * left unhandled. They need each file's TypeScript project, so they run on the TypeScript files a package's tsconfig
 * holds; the browser parts of features (typechecked by the admin's Nuxt project), the starters (their frameworks
 * generate their types) and the scripts outside any tsconfig are left out.
 */
const TYPED_FILES = ['shade/**/*.ts', 'apps/api/**/*.ts', 'packages/*/src/**/*.ts', 'packages/*/test/**/*.ts', 'e2e/*.ts', 'e2e/tests/**/*.ts']
const UNTYPED_FILES = [
  'shade/features/*/admin/**', 'shade/business/*/admin/**', 'shade/fields/*/admin/**', 'shade/test/features/*/admin/**', 'shade/test/business/*/admin/**', 'shade/test/fields/*/admin/**',
  'shade/test/testing/fixtures/plugins/*/site/**', 'shade/plugin-sdk/site.ts',
  // packages/astro/tsconfig.json leaves these to `astro check` (tsconfig.astro.json).
  'packages/astro/src/blocks/index.ts', 'packages/astro/src/blocks/components.ts', 'packages/astro/src/blocks/code.ts',
  'packages/astro/test/blocks/code.test.ts', 'packages/astro/src/site/index.ts', 'packages/astro/test/blocks/parity.test.ts',
  'packages/astro/src/tree/index.ts', 'packages/astro/test/tree/tree.test.ts', 'packages/astro/test/site/Image.test.ts',
  'packages/astro/test/site/consent.test.ts',
  // packages/nuxt/tsconfig.json holds its source only.
  'packages/nuxt/test/**'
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
      'e2e/playwright-report/**', 'e2e/test-results/**', 'e2e/.data/**', '**/migrations/**',
      // What the starters' frameworks generate and build (starters/).
      'starters/next/.next/**', 'starters/next/next-env.d.ts', 'starters/nuxt/.nuxt/**', 'starters/sveltekit/.svelte-kit/**', 'starters/sveltekit/build/**']
  },
  {
    plugins: { shade: { rules: { ...pluginNamesPlugin.rules, ...importExtensionsPlugin.rules } } },
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }],
      'shade/no-plugin-names': 'error'
    }
  },
  {
    // Node runs the TypeScript source in development and resolves no extensionless path (scripts/import-extensions.mjs).
    files: ['**/*.ts', '**/*.tsx'],
    rules: { 'shade/import-extensions': 'error' }
  },
  // A SvelteKit route's types are `./$types`, a module SvelteKit generates beside the route, never a file there.
  { files: ['starters/sveltekit/src/routes/**'], rules: { 'shade/import-extensions': 'off' } },
  // A Nuxt page is named by its path (`index.vue`, `[...slug].vue`), as Nuxt's own lint config allows.
  { files: ['starters/nuxt/app/pages/**/*.vue'], rules: { 'vue/multi-word-component-names': 'off' } },
  // Everywhere first; the groups below each repeat it with their own patterns.
  { rules: restrict() },
  {
    // The rule itself names them; a plugin repository's own files are its to name.
    files: ['scripts/plugin-names.mjs'],
    rules: { 'shade/no-plugin-names': 'off' }
  },
  {
    // Page files are named after their route, as in the app's own pages/ folder.
    files: ['shade/features/*/admin/pages/**/*.vue', 'shade/business/*/admin/pages/**/*.vue'],
    rules: { 'vue/multi-word-component-names': 'off' }
  },
  {
    files: ['shade/**'],
    rules: restrict(INSIDE, NO_ENGINE)
  },
  {
    files: ['shade/features/**', 'shade/business/**', 'shade/blocks/**', 'shade/fields/**'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS)
  },
  {
    files: ['shade/features/*/shared/**', 'shade/business/*/shared/**', 'shade/fields/*/shared.ts', 'shade/fields/shared.ts', 'shade/fields/types.ts', 'shade/fields/base.ts', 'shade/plugin-sdk/shared.ts'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS, SHARED_RULE)
  },
  {
    files: ['shade/features/*/admin/**', 'shade/business/*/admin/**', 'shade/fields/*/admin/**', 'shade/plugin-sdk/site.ts'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS, BROWSER_RULE)
  },
  {
    files: ['shade/plugin-sdk/**'],
    ignores: ['shade/plugin-sdk/shared.ts', 'shade/plugin-sdk/site.ts', TESTS],
    rules: restrict(INSIDE, NO_ENGINE, NO_PLUGINS)
  },
  // Tests may load the fixture plugins (that is what they are for); everything else about their part still holds.
  { files: TEST_FOLDERS, rules: restrict(INSIDE, NO_ENGINE) },
  { files: ['shade/test/features/*/shared/**/*.test.ts', 'shade/test/business/*/shared/**/*.test.ts'], rules: restrict(INSIDE, NO_ENGINE, SHARED_RULE) },
  { files: ['shade/test/features/*/admin/**/*.test.ts', 'shade/test/business/*/admin/**/*.test.ts', 'shade/test/fields/*/admin/**/*.test.ts'], rules: restrict(INSIDE, NO_ENGINE, BROWSER_RULE) },
  // Core's fixture plugins are written like any plugin: only the SDK, and the browser parts' own rules on top.
  { files: ['shade/test/testing/fixtures/plugins/*/*.ts'], rules: restrict(INSIDE, SDK_ROOT) },
  { files: ['shade/test/testing/fixtures/plugins/*/server/**'], rules: restrict(INSIDE, SDK_DEEP) },
  { files: ['shade/test/testing/fixtures/plugins/*/shared/**'], rules: restrict(INSIDE, SDK_DEEP, SHARED_RULE) },
  { files: ['shade/test/testing/fixtures/plugins/*/admin/**', 'shade/test/testing/fixtures/plugins/*/site/**'], rules: restrict(INSIDE, SDK_DEEP, BROWSER_RULE) },
  // Browser tests run on several servers at once: each spec takes `test` from e2e/test.ts, which picks its worker's.
  {
    files: ['e2e/tests/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: '@playwright/test', message: 'Import from ../test: it points each worker at its own server (e2e/servers.ts).' }], patterns: [NO_REDIS] }]
    }
  },
  // Sites read content through the sdk over HTTP, never core or the database: the Astro package's components too.
  // (SHADE's own site, `shade-site`, checks the same in its own repository.) Of core, the packages use only its read
  // client and the shapes it reads (`sdk`, `schema`), never the plugin SDK or the test instance: that is all the
  // frontend kit may depend on once it has its own repository (decision 0020 point 5.4).
  {
    files: ['packages/**', 'starters/**'],
    rules: restrict({
      regex: '^(@shadestack/(core(?!/(schema|sdk)$)|plugin-sdk|e2e)($|/.*)|drizzle-orm(/.*)?|postgres|sharp|@modelcontextprotocol/.*)$',
      message: 'Sites read content through the sdk over HTTP: of core, only @shadestack/core/sdk and /schema, never the database or the plugin SDK (AGENTS.md, decision 0020 point 5).'
    })
  },
  // The Redis driver: the one place that imports Redis's client (decision 0003 point 3), and its tests: the test Redis
  // helper and the test of the messages between containers connect to the real one.
  { files: ['apps/api/src/redis/**', 'apps/api/test/redis/**', 'apps/api/test/testing/redis.ts', 'apps/api/test/bootstrap/runtime.messages.test.ts'], rules: { 'no-restricted-imports': 'off' } },
  ...typeAware
).override('gitignore', config => ({ ...config, ignores: (config.ignores ?? []).filter(glob => !OUTER_SUBMODULES.has(glob)) }))
