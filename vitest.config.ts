import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['shade/**/*.test.ts', 'apps/api/src/**/*.test.ts', 'apps/admin/server/**/*.test.ts', 'apps/admin/scripts/**/*.test.ts', 'apps/site/src/**/*.test.ts', 'apps/site/runner/**/*.test.ts', 'apps/docs/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx'],
    environment: 'node'
  }
})
