// @ts-check
// Lints everything outside apps/admin (which has its own Nuxt-aware config). Same style as the admin, plus the
// folder rules of decision 0009 (browser parts never reach server code) and decision 0044, point 9 (core never
// names a plugin: scripts/plugin-names.mjs).
import { createConfigForNuxt } from '@nuxt/eslint-config/flat'
import { pluginNamesPlugin } from './scripts/plugin-names.mjs'

const SERVER_ONLY = ['drizzle-orm', 'drizzle-orm/*', 'postgres', 'sharp', '@modelcontextprotocol/*', 'node:*']
const SERVER_PARTS = ['**/server', '**/server/**', '**/platform/db', '**/platform/db/**']

/** Code inside shade/ never imports the package's own entry points. */
const INSIDE = { group: ['@shadestack/core/*'], message: 'Inside shade/, import the defining file by relative path.' }
/** Core's code never imports its fixture plugins; only tests use them. */
const TESTS = '**/*.test.ts'
const NO_PLUGINS = { regex: 'plugins/fixtures/', message: 'Core never imports a plugin; its fixture plugins are for tests (decision 0044).' }
/*
 * Plugins reach SHADE only through its plugin SDK package, `@shadestack/plugin-sdk/*` (decisions 0031, 0044), as they do
 * from their own repositories: no relative import leaves the plugin's folder, and no other SHADE package is used.
 * DEEP is for files in a part folder (server/, shared/, admin/, site/), ROOT for the manifest and its test.
 */
const sdkOnly = levels => ({
  regex: `^(([.][.]/){${levels}}|@shadestack/core($|/))`,
  message: 'Plugins use SHADE only through @shadestack/plugin-sdk, never a path out of their own folder (decision 0044).'
})
const SDK_DEEP = sdkOnly(2)
const SDK_ROOT = sdkOnly(1)

const SHARED_RULE = {
  group: ['**/server', '**/server/**', '**/admin', '**/admin/**', '**/site', '**/site/**', ...SERVER_ONLY],
  message: 'shared/ is browser-safe: types and input schemas only (decision 0009).'
}
const BROWSER_RULE = {
  group: [...SERVER_PARTS, ...SERVER_ONLY],
  message: 'admin/ and site/ run in the browser or the site build: no server code (decision 0009). Use shared/ or the API.'
}

// A later `no-restricted-imports` replaces an earlier one for the same file, so each group lists all its patterns.
const restrict = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] })

export default createConfigForNuxt({
  features: {
    stylistic: { commaDangle: 'never', braceStyle: '1tbs' }
  }
}).append(
  {
    ignores: ['apps/admin/**', '**/.astro/**', '**/dist/**', '**/.output/**', '**/node_modules/**', 'docs/archive/**',
      'e2e/playwright-report/**', 'e2e/test-results/**', 'e2e/.data/**', '**/migrations/**']
  },
  {
    plugins: { shade: pluginNamesPlugin },
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }],
      'shade/no-plugin-names': 'error'
    }
  },
  {
    // The rule itself names them; a plugin repository's own files are its to name.
    files: ['scripts/plugin-names.mjs'],
    rules: { 'shade/no-plugin-names': 'off' }
  },
  {
    // Page files are named after their route, as in the app's own pages/ folder.
    files: ['shade/features/*/admin/pages/**/*.vue'],
    rules: { 'vue/multi-word-component-names': 'off' }
  },
  {
    files: ['shade/**'],
    rules: restrict(INSIDE)
  },
  {
    files: ['shade/features/**', 'shade/blocks/**', 'shade/fields/**'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_PLUGINS)
  },
  {
    files: ['shade/features/*/shared/**', 'shade/fields/*/shared.ts', 'shade/fields/shared.ts', 'shade/fields/types.ts', 'shade/fields/base.ts', 'shade/plugin-sdk/shared.ts'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_PLUGINS, SHARED_RULE)
  },
  {
    files: ['shade/features/*/admin/**', 'shade/fields/*/admin/**', 'shade/plugin-sdk/site.ts'],
    ignores: [TESTS],
    rules: restrict(INSIDE, NO_PLUGINS, BROWSER_RULE)
  },
  {
    files: ['shade/plugin-sdk/**'],
    ignores: ['shade/plugin-sdk/shared.ts', 'shade/plugin-sdk/site.ts', TESTS],
    rules: restrict(INSIDE, NO_PLUGINS)
  },
  // Tests may load the fixture plugins (that is what they are for); everything else about their part still holds.
  { files: ['shade/features/**/*.test.ts', 'shade/blocks/**/*.test.ts', 'shade/fields/**/*.test.ts', 'shade/plugin-sdk/**/*.test.ts'], rules: restrict(INSIDE) },
  { files: ['shade/features/*/shared/**/*.test.ts'], rules: restrict(INSIDE, SHARED_RULE) },
  { files: ['shade/features/*/admin/**/*.test.ts', 'shade/fields/*/admin/**/*.test.ts'], rules: restrict(INSIDE, BROWSER_RULE) },
  // Core's fixture plugins are written like any plugin: only the SDK, and the browser parts' own rules on top.
  { files: ['shade/platform/plugins/fixtures/*/*.ts'], rules: restrict(INSIDE, SDK_ROOT) },
  { files: ['shade/platform/plugins/fixtures/*/server/**'], rules: restrict(INSIDE, SDK_DEEP) },
  { files: ['shade/platform/plugins/fixtures/*/shared/**'], rules: restrict(INSIDE, SDK_DEEP, SHARED_RULE) },
  { files: ['shade/platform/plugins/fixtures/*/admin/**', 'shade/platform/plugins/fixtures/*/site/**'], rules: restrict(INSIDE, SDK_DEEP, BROWSER_RULE) },
  // Browser tests run on several servers at once: each spec takes `test` from e2e/test.ts, which picks its worker's.
  {
    files: ['e2e/tests/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: '@playwright/test', message: 'Import from ../test: it points each worker at its own server (e2e/servers.ts).' }] }]
    }
  },
  // Sites read content through the sdk over HTTP, never core or the database: the Astro package's components too.
  // (SHADE's own site, `shade-site`, checks the same in its own repository.)
  {
    files: ['packages/**'],
    rules: restrict({
      regex: '^(@shadestack/core/(core|db|mcp|plugins)|@shadestack/core/(core|db|mcp)/.*|drizzle-orm(/.*)?|postgres|sharp|@modelcontextprotocol/.*)$',
      message: 'Sites read content through the sdk over HTTP, never core or the database (CLAUDE.md).'
    })
  }
)
