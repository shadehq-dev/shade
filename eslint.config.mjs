// @ts-check
// Lints everything outside apps/admin (which has its own Nuxt-aware config). Same style as the admin, plus the
// folder rules of decision 0009: browser parts never reach server code, features never reach plugins.
import { createConfigForNuxt } from '@nuxt/eslint-config/flat'

const SERVER_ONLY = ['drizzle-orm', 'drizzle-orm/*', 'postgres', 'sharp', '@modelcontextprotocol/*', 'node:*']
const SERVER_PARTS = ['**/server', '**/server/**', '**/platform/db', '**/platform/db/**']

/** Rules for code inside shade/: never plugins or the instance config, never the package's own entry points. */
const CORE = [
  { group: ['@shadecms/contact-form', '@shadecms/contact-form/*', '@shadecms/commerce', '@shadecms/commerce/*', '@shadecms/config', '@shadecms/config/*'], message: 'Core never imports plugins or the instance configuration (decision 0009).' },
  { group: ['@shadecms/shade/*'], message: 'Inside shade/, import the defining file by relative path.' }
]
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
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }]
    }
  },
  {
    // Page files are named after their route, as in the app's own pages/ folder.
    files: ['shade/features/*/admin/pages/**/*.vue'],
    rules: { 'vue/multi-word-component-names': 'off' }
  },
  {
    files: ['shade/**'],
    rules: restrict(...CORE)
  },
  {
    files: ['shade/features/*/shared/**'],
    rules: restrict(...CORE, {
      group: ['**/server', '**/server/**', '**/admin', '**/admin/**', '**/site', '**/site/**', ...SERVER_ONLY],
      message: 'shared/ is browser-safe: types and input schemas only (decision 0009).'
    })
  },
  {
    files: ['shade/features/*/admin/**', 'shade/features/*/site/**'],
    rules: restrict(...CORE, {
      group: [...SERVER_PARTS, ...SERVER_ONLY],
      message: 'admin/ and site/ run in the browser or the site build: no server code (decision 0009). Use shared/ or the API.'
    })
  },
  {
    files: ['apps/site/**'],
    rules: restrict({
      regex: '^(@shadecms/shade/(core|db|mcp|modules)(/.*)?|drizzle-orm(/.*)?|postgres|sharp|@modelcontextprotocol/.*)$',
      message: 'The site reads content through the sdk over HTTP, never core or the database (CLAUDE.md).'
    })
  }
)
