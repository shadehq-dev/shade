// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import betterTailwindcss from 'eslint-plugin-better-tailwindcss'
import { getDefaultAttributes } from 'eslint-plugin-better-tailwindcss/api/defaults'
import { pluginNamesPlugin } from '../../scripts/plugin-names.mjs'

export default withNuxt(
  {
    // Core never names a plugin (decision 0044, point 9; scripts/plugin-names.mjs).
    plugins: { shade: pluginNamesPlugin },
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }],
      'shade/no-plugin-names': 'error'
    }
  },
  {
    // The admin screens run in the browser: they reach the server only through /api (CLAUDE.md, decision 0009).
    files: ['app/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          // Everything server-side; `core/permissions` is browser-safe and stays allowed.
          regex: '^(@shadecms/shade/core(?!/permissions$)(/.*)?|@shadecms/shade/(db|mcp|plugins)(/.*)?|drizzle-orm(/.*)?|postgres|sharp|(~~|[.][.])/server/.*)$',
          message: 'Admin screens call /api; only @shadecms/shade/core/permissions and browser-safe parts may be imported.'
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
