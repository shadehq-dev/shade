import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['shade/**/*.test.ts', 'apps/admin/server/**/*.test.ts', 'apps/admin/scripts/**/*.test.ts', 'apps/site/src/**/*.test.ts'],
    environment: 'node'
  }
})
