import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [{
      test: {
        name: 'shade',
        environment: 'node',
        include: ['shade/**/*.test.ts', 'apps/api/src/**/*.test.ts', 'apps/admin/server/**/*.test.ts', 'apps/admin/scripts/**/*.test.ts', 'apps/site/src/**/*.test.ts', 'apps/site/runner/**/*.test.ts', 'apps/docs/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx'],
        // The SvelteKit package's tests need Svelte's compiler: their own project below.
        exclude: ['packages/sveltekit/**', '**/node_modules/**']
      }
    }, 'packages/sveltekit/vitest.config.ts']
  }
})
