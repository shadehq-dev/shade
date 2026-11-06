// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import betterTailwindcss from 'eslint-plugin-better-tailwindcss'
import { getDefaultAttributes } from 'eslint-plugin-better-tailwindcss/api/defaults'
import { pluginNamesPlugin } from '../../scripts/plugin-names.mjs'

export default withNuxt(
  {
    // Core never names a plugin (decision 0007; scripts/plugin-names.mjs).
    plugins: { shade: pluginNamesPlugin },
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }],
      'shade/no-plugin-names': 'error'
    }
  },
  {
    // Only the API's Redis driver imports a Redis client (decision 0003); the admin never does.
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['ioredis', 'ioredis/*'], message: 'Only apps/api/src/redis/ imports a Redis client (decision 0003).' }] }]
    }
  },
  {
    // The admin screens run in the browser: they reach the server only through /api (AGENTS.md, decision 0004).
    files: ['app/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          // Everything server-side; `@shadestack/core/permissions` is browser-safe and stays allowed.
          regex: '^(@shadestack/core/services(/.*)?|@shadestack/core/(db|mcp|plugins)(/.*)?|drizzle-orm(/.*)?|postgres|sharp|ioredis(/.*)?|(~~|[.][.])/server/.*)$',
          message: 'Admin screens call /api; only @shadestack/core/permissions and browser-safe parts may be imported.'
        }]
      }]
    }
  },
  betterTailwindcss.configs['correctness-error'],
  {
    settings: {
      'better-tailwindcss': {
        entryPoint: 'app/assets/css/main.css',
        attributes: [
          ...getDefaultAttributes(),
          ['^v-bind:ui$', [{ match: 'objectValues' }]]
        ]
      }
    }
  }
)
