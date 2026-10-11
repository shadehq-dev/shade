import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['shade/**/*.test.ts', 'modules/*/src/**/*.test.ts', 'apps/admin/server/**/*.test.ts', 'apps/admin/scripts/**/*.test.ts'],
    environment: 'node'
  }
})
