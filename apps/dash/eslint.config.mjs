// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import betterTailwindcss from 'eslint-plugin-better-tailwindcss'
import { getDefaultAttributes } from 'eslint-plugin-better-tailwindcss/api/defaults'
import { installedModuleNamesPlugin } from '../../scripts/installed-module-names.mjs'

export default withNuxt(
  {
    // Core never names a module (decision 0011; scripts/installed-module-names.mjs).
    plugins: { shade: installedModuleNamesPlugin },
    rules: {
      'vue/no-multiple-template-root': 'off',
      'vue/max-attributes-per-line': ['error', { singleline: 3 }],
      'shade/no-installed-module-names': 'error'
    }
  },
  {
    // Only the API's Redis driver imports a Redis client (decision 0007); the admin never does.
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['ioredis', 'ioredis/*'], message: 'Only apps/api/src/redis/ imports a Redis client (decision 0007).' }] }]
    }
  },
  {
    // The admin screens run in the browser: they reach the server only through /api (AGENTS.md, decision 0003).
    files: ['app/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          // Everything server-side; `@shadestack/core/permissions` is browser-safe and stays allowed.
          regex: '^(@shadestack/core/services(/.*)?|@shadestack/core/(db|mcp|plugins|testing)(/.*)?|drizzle-orm(/.*)?|postgres|sharp|ioredis(/.*)?|(~~|[.][.])/server/.*)$',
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
  },
  {
    // Type-aware rules (engineering-principles.md, "Type safety"), as in SHADE's own lint: on the TypeScript files the
    // Nuxt projects (.nuxt/tsconfig.*.json) and scripts/tsconfig.json hold. Vue files are left to `nuxt typecheck`.
    // eslint-suppressions.json keeps what they can't see: a `.vue` component imported into a .ts file has no type for
    // TypeScript without Vue's language tools (useConfirm, useDashboardCards), so it reads as an error type. ESLint
    // fails on a new finding and on a suppression no longer needed (`--prune-suppressions` removes it).
    files: ['app/**/*.ts', 'modules/**/*.ts', 'scripts/**/*.ts', 'test/**/*.ts'],
    languageOptions: { parserOptions: { project: ['./.nuxt/tsconfig.app.json', './.nuxt/tsconfig.node.json', './scripts/tsconfig.json'], tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-floating-promises': 'error'
    }
  },
  {
    // Tests read what they check as it comes; a promise left floating is still refused.
    files: ['test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off'
    }
  }
)
